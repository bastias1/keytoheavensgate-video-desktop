//! The Picked Files: the files the User picked with Send to keytoheavensgate, in the order they were passed, and the
//! temporary `.mp4` made from each `.mkv`. The webview may read, and the app send, only these.

use std::future::Future;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

type Allow = Box<dyn Fn(&Path) -> Result<(), String> + Send + Sync>;

pub struct Picked {
    /// Lets the webview read a file (the asset protocol's scope, empty in tauri.conf.json).
    allow: Allow,
    /// Append-only, so the window keeps its order whenever it reads the list again.
    files: Mutex<Vec<String>>,
    /// Until they're discarded.
    remuxes: Mutex<Vec<String>>,
    /// Discarded remuxes whose deletion failed (e.g. Windows still holding a handle), retried on exit.
    leftovers: Mutex<Vec<String>>,
}

fn not_picked(path: &str) -> String {
    format!("{path} wasn't sent from the right-click menu.")
}

impl Picked {
    pub fn new(allow: impl Fn(&Path) -> Result<(), String> + Send + Sync + 'static) -> Self {
        Self { allow: Box::new(allow), files: Mutex::default(), remuxes: Mutex::default(), leftovers: Mutex::default() }
    }

    /// Records a file the right-click menu passed, lets the webview read it, and returns the updated Picked Files.
    pub fn add(&self, path: String) -> Result<Vec<String>, String> {
        (self.allow)(Path::new(&path))?;
        let mut files = self.files.lock().unwrap();
        files.push(path);
        Ok(files.clone())
    }

    pub fn files(&self) -> Vec<String> {
        self.files.lock().unwrap().clone()
    }

    /// Refuses a path that is neither a Picked File nor a remux of one, whatever the webview asks for.
    pub fn check(&self, path: &str) -> Result<(), String> {
        let known = |list: &Mutex<Vec<String>>| list.lock().unwrap().iter().any(|p| p == path);
        if known(&self.files) || known(&self.remuxes) { Ok(()) } else { Err(not_picked(path)) }
    }

    /// Remuxes a Picked File to a temporary `.mp4` with `run` (given the output path) and returns its path.
    /// A failed `run` leaves no file behind.
    pub async fn remux<F: Future<Output = Result<(), String>>>(&self, path: &str, run: impl FnOnce(PathBuf) -> F) -> Result<String, String> {
        if !self.files.lock().unwrap().iter().any(|p| p == path) {
            return Err(not_picked(path));
        }
        let nanos = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_nanos();
        let output = std::env::temp_dir().join(format!("heavensgate-{nanos}.mp4"));
        let result = async {
            run(output.clone()).await?;
            (self.allow)(&output)
        }
        .await;
        if result.is_err() {
            // FFmpeg may leave a partial file behind.
            let _ = std::fs::remove_file(&output);
        }
        result?;
        let output = output.to_string_lossy().into_owned();
        self.remuxes.lock().unwrap().push(output.clone());
        Ok(output)
    }

    /// Deletes a remux, whether it was sent or not; other paths, the Picked Files among them, are left alone.
    /// If deletion fails (e.g. a handle is still closing on Windows), the path is kept for `drain` on exit.
    pub fn discard(&self, path: &str) {
        let removed = {
            let mut remuxes = self.remuxes.lock().unwrap();
            remuxes.iter().position(|p| p == path).map(|i| remuxes.remove(i))
        };
        if let Some(removed) = removed {
            if let Err(e) = std::fs::remove_file(&removed) {
                if e.kind() != std::io::ErrorKind::NotFound {
                    self.leftovers.lock().unwrap().push(removed);
                }
            }
        }
    }

    /// Deletes every remux left, including any earlier `discard` that couldn't delete its file yet.
    pub fn drain(&self) {
        for path in self.remuxes.lock().unwrap().drain(..) {
            let _ = std::fs::remove_file(path);
        }
        for path in self.leftovers.lock().unwrap().drain(..) {
            let _ = std::fs::remove_file(path);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;

    /// Picked Files whose webview allowances the test can read.
    fn picked() -> (Picked, Arc<Mutex<Vec<PathBuf>>>) {
        let allowed = Arc::new(Mutex::new(Vec::new()));
        let record = allowed.clone();
        let picked = Picked::new(move |path| {
            record.lock().unwrap().push(path.to_owned());
            Ok(())
        });
        (picked, allowed)
    }

    /// A Picked File on disk, so a test can see it isn't deleted.
    fn clip(name: &str) -> String {
        let path = std::env::temp_dir().join(name);
        std::fs::write(&path, "mkv").unwrap();
        path.to_string_lossy().into_owned()
    }

    async fn write(output: PathBuf) -> Result<(), String> {
        std::fs::write(output, "mp4").map_err(|e| e.to_string())
    }

    #[test]
    fn only_picked_files_pass_and_the_webview_may_read_them() {
        let (picked, allowed) = picked();
        picked.add("C:\\clips\\a.mp4".into()).unwrap();

        assert_eq!(picked.files(), ["C:\\clips\\a.mp4"]);
        assert_eq!(*allowed.lock().unwrap(), [PathBuf::from("C:\\clips\\a.mp4")]);
        assert_eq!(picked.check("C:\\clips\\a.mp4"), Ok(()));
        assert_eq!(picked.check("C:\\secrets.txt"), Err("C:\\secrets.txt wasn't sent from the right-click menu.".into()));
    }

    #[tokio::test]
    async fn a_remux_passes_the_check_until_it_is_discarded_and_deleted() {
        let (picked, allowed) = picked();
        let mkv = clip("heavensgate-picked-test-a.mkv");
        picked.add(mkv.clone()).unwrap();

        let mp4 = picked.remux(&mkv, write).await.unwrap();

        assert!(Path::new(&mp4).exists());
        assert!(allowed.lock().unwrap().contains(&PathBuf::from(&mp4)));
        assert_eq!(picked.check(&mp4), Ok(()));
        picked.discard(&mp4);
        assert!(!Path::new(&mp4).exists());
        assert!(picked.check(&mp4).is_err());
        std::fs::remove_file(mkv).unwrap();
    }

    #[tokio::test]
    async fn only_a_picked_file_is_remuxed() {
        let (picked, _) = picked();

        let refused = picked.remux("C:\\clips\\b.mkv", |_| async { panic!("ran for a file that wasn't picked") }).await;

        assert_eq!(refused, Err("C:\\clips\\b.mkv wasn't sent from the right-click menu.".into()));
    }

    #[tokio::test]
    async fn a_failed_remux_leaves_no_file_and_isnt_recorded() {
        let (picked, _) = picked();
        picked.add("C:\\clips\\c.mkv".into()).unwrap();
        let partial = Arc::new(Mutex::new(PathBuf::new()));
        let seen = partial.clone();

        let failed = picked
            .remux("C:\\clips\\c.mkv", |output| async move {
                std::fs::write(&output, "half").unwrap();
                *seen.lock().unwrap() = output;
                Err("Couldn't convert the .mkv to .mp4: broken".into())
            })
            .await;

        assert_eq!(failed, Err("Couldn't convert the .mkv to .mp4: broken".into()));
        let partial = partial.lock().unwrap().clone();
        assert!(!partial.exists());
        assert!(picked.check(&partial.to_string_lossy()).is_err());
    }

    #[test]
    fn discarding_a_picked_file_leaves_it_alone() {
        let (picked, _) = picked();
        let mkv = clip("heavensgate-picked-test-d.mkv");
        picked.add(mkv.clone()).unwrap();

        picked.discard(&mkv);

        assert!(Path::new(&mkv).exists());
        std::fs::remove_file(mkv).unwrap();
    }

    #[tokio::test]
    async fn draining_deletes_every_remux_left() {
        let (picked, _) = picked();
        let mkv = clip("heavensgate-picked-test-e.mkv");
        picked.add(mkv.clone()).unwrap();
        let first = picked.remux(&mkv, write).await.unwrap();
        let second = picked.remux(&mkv, write).await.unwrap();

        picked.drain();

        assert!(!Path::new(&first).exists() && !Path::new(&second).exists());
        assert!(Path::new(&mkv).exists());
        std::fs::remove_file(mkv).unwrap();
    }

    #[cfg(windows)]
    #[tokio::test]
    async fn a_remux_held_open_during_discard_stops_passing_check_and_is_deleted_on_drain() {
        use std::os::windows::fs::OpenOptionsExt;

        let (picked, _) = picked();
        let mkv = clip("heavensgate-picked-test-f.mkv");
        picked.add(mkv.clone()).unwrap();
        let mp4 = picked.remux(&mkv, write).await.unwrap();

        // Hold the file open with no sharing so Windows refuses remove_file during discard.
        let lock = std::fs::OpenOptions::new().read(true).share_mode(0).open(&mp4).unwrap();
        picked.discard(&mp4);

        assert!(picked.check(&mp4).is_err());
        assert!(Path::new(&mp4).exists());

        drop(lock);
        picked.drain();

        assert!(!Path::new(&mp4).exists());
        std::fs::remove_file(mkv).unwrap();
    }
}
