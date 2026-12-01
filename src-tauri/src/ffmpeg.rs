//! FFmpeg, downloaded once to remux `.mkv` into `.mp4` (spec: Remuxing `.mkv`).

use std::ffi::OsString;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::Stdio;

use sha2::{Digest, Sha256};
use tokio::io::AsyncWriteExt;

/// A pinned Windows build (FFmpeg 6.1.1, a single ffmpeg.exe) and its SHA-256 as GitHub reports it.
const FFMPEG_URL: &str = "https://github.com/eugeneware/ffmpeg-static/releases/download/b6.1.1/ffmpeg-win32-x64";
const FFMPEG_SHA256: &str = "04e1307997530f9cf2fe35cba2ca7e8875ca91da02f89d6c7243df819c94ad00";

/// `ffmpeg.exe` in `dir`, downloaded first if it's missing or changed; `on_progress` gets the downloaded fraction.
/// Called before each remux, so the hash is checked before each run.
pub async fn ensure(dir: &Path, on_progress: impl Fn(f64)) -> Result<PathBuf, String> {
    let exe = dir.join("ffmpeg.exe");
    if pinned(&exe).await? {
        return Ok(exe);
    }
    download(&exe, on_progress).await?;
    if !pinned(&exe).await? {
        let _ = std::fs::remove_file(&exe);
        return Err("The FFmpeg download didn't match its expected hash, so it was deleted. Try again later.".into());
    }
    Ok(exe)
}

/// `hash_matches` for the pinned build, off the async threads: it reads all 83 MB.
async fn pinned(exe: &Path) -> Result<bool, String> {
    let exe = exe.to_owned();
    tokio::task::spawn_blocking(move || hash_matches(&exe, FFMPEG_SHA256)).await.map_err(|e| e.to_string())?
}

async fn download(exe: &Path, on_progress: impl Fn(f64)) -> Result<(), String> {
    let fail = |e: &dyn std::fmt::Display| format!("Couldn't download FFmpeg: {e}");
    if let Some(dir) = exe.parent() {
        tokio::fs::create_dir_all(dir).await.map_err(|e| fail(&e))?;
    }
    let mut res = reqwest::get(FFMPEG_URL).await.map_err(|e| fail(&e))?;
    if !res.status().is_success() {
        return Err(fail(&res.status()));
    }
    let total = res.content_length();
    let mut file = tokio::fs::File::create(exe).await.map_err(|e| fail(&e))?;
    let mut done = 0;
    while let Some(chunk) = res.chunk().await.map_err(|e| fail(&e))? {
        file.write_all(&chunk).await.map_err(|e| fail(&e))?;
        done += chunk.len() as u64;
        if let Some(total) = total {
            on_progress(done as f64 / total as f64);
        }
    }
    file.flush().await.map_err(|e| fail(&e))
}

/// Rewraps `input` as the `.mp4` at `output`; a failure gives FFmpeg's last line.
pub async fn remux(ffmpeg: &Path, input: &Path, output: &Path) -> Result<(), String> {
    let mut command = tokio::process::Command::new(ffmpeg);
    command.args(remux_args(input, output)).stdin(Stdio::null()).stdout(Stdio::null());
    // CREATE_NO_WINDOW: no console flashing up over the app.
    #[cfg(windows)]
    command.creation_flags(0x0800_0000);
    let out = command.output().await.map_err(|e| format!("Couldn't start FFmpeg: {e}"))?;
    if !out.status.success() {
        let stderr = String::from_utf8_lossy(&out.stderr);
        let reason = stderr.lines().last().unwrap_or_default().trim();
        return Err(format!("Couldn't convert the .mkv to .mp4: {reason}"));
    }
    Ok(())
}

/// Whether the file at `path` has this SHA-256 (lowercase hex); a missing file doesn't.
pub fn hash_matches(path: &Path, sha256: &str) -> Result<bool, String> {
    let fail = |e: std::io::Error| format!("Couldn't check FFmpeg at {}: {e}", path.display());
    let mut file = match std::fs::File::open(path) {
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(false),
        file => file.map_err(fail)?,
    };
    let mut hasher = Sha256::new();
    let mut buffer = vec![0; 1024 * 1024];
    loop {
        let read = file.read(&mut buffer).map_err(fail)?;
        if read == 0 {
            break;
        }
        hasher.update(&buffer[..read]);
    }
    let hex: String = hasher.finalize().iter().map(|b| format!("{b:02x}")).collect();
    Ok(hex == sha256)
}

/// `ffmpeg` arguments that rewrap `input` as an `.mp4` without re-encoding.
/// Only the first video and first audio stream (if any): OBS can add more tracks, and MP4 may not take them.
pub fn remux_args(input: &Path, output: &Path) -> Vec<OsString> {
    let mut args: Vec<OsString> = vec!["-i".into(), input.into()];
    args.extend(["-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-movflags", "+faststart"].map(OsString::from));
    args.push(output.into());
    args
}

#[cfg(test)]
mod tests {
    use super::*;

    // SHA-256 of "abc", from FIPS 180-2's worked example.
    const ABC: &str = "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad";

    fn file_with(contents: &str) -> std::path::PathBuf {
        let path = std::env::temp_dir().join(format!("heavensgate-test-{}-{contents}", std::process::id()));
        std::fs::write(&path, contents).unwrap();
        path
    }

    #[test]
    fn a_file_with_the_pinned_hash_matches() {
        assert!(hash_matches(&file_with("abc"), ABC).unwrap());
    }

    #[test]
    fn a_changed_file_doesnt_match() {
        assert!(!hash_matches(&file_with("abd"), ABC).unwrap());
    }

    #[test]
    fn a_missing_file_doesnt_match() {
        assert!(!hash_matches(&std::env::temp_dir().join("heavensgate-test-not-there"), ABC).unwrap());
    }

    #[test]
    fn remuxing_copies_the_first_video_and_audio_streams_with_faststart() {
        let args = remux_args(Path::new(r"C:\Videos\clip.mkv"), Path::new(r"C:\Temp\clip.mp4"));
        assert_eq!(
            args,
            [r"-i", r"C:\Videos\clip.mkv", "-map", "0:v:0", "-map", "0:a:0?", "-c", "copy", "-movflags", "+faststart", r"C:\Temp\clip.mp4"]
                .map(std::ffi::OsString::from)
        );
    }
}
