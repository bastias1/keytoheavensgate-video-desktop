; "Send to keytoheavensgate" on the right-click menu of .mp4 and .mkv files, for this User only (spec: Right-click menu).
; The registry key keeps its old name, Heavensgate: nobody sees it, and installs from before the rename used it too.
!macro HEAVENSGATE_ADD_MENU EXT
  !define /redef HEAVENSGATE_KEY "Software\Classes\SystemFileAssociations\${EXT}\shell\Heavensgate"
  WriteRegStr HKCU "${HEAVENSGATE_KEY}" "MUIVerb" "Send to keytoheavensgate"
  WriteRegStr HKCU "${HEAVENSGATE_KEY}" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe"
  ; Player keeps the entry with more than 15 files selected; Windows then starts one process per file.
  WriteRegStr HKCU "${HEAVENSGATE_KEY}" "MultiSelectModel" "Player"
  WriteRegStr HKCU "${HEAVENSGATE_KEY}\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
!macroend

; The app was called "Heavensgate" before, and Windows takes the rename for another app, so an old install would stay
; beside this one. Its uninstaller runs first, quietly: that keeps its app data (the stored log-in, FFmpeg). It also
; deletes the right-click entry, which POSTINSTALL then writes back.
!macro NSIS_HOOK_PREINSTALL
  Push $R0
  ReadRegStr $R0 HKCU "Software\Microsoft\Windows\CurrentVersion\Uninstall\Heavensgate" "InstallLocation"
  StrCmp $R0 "" heavensgate_old_done
    StrCpy $R0 $R0 -1 1 ; InstallLocation is written in quotes
    ; _?= runs the uninstaller in place, so ExecWait waits for it, but leaves it and its folder behind.
    ExecWait '"$R0\uninstall.exe" /S _?=$R0'
    Delete "$R0\uninstall.exe"
    RMDir "$R0"
  heavensgate_old_done:
  Pop $R0
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro HEAVENSGATE_ADD_MENU ".mp4"
  !insertmacro HEAVENSGATE_ADD_MENU ".mkv"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.mp4\shell\Heavensgate"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.mkv\shell\Heavensgate"
!macroend
