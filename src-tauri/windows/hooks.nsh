; "Send to Heavensgate" on the right-click menu of .mp4 files, for this User only (spec: Right-click menu).
!define HEAVENSGATE_MP4_KEY "Software\Classes\SystemFileAssociations\.mp4\shell\Heavensgate"

!macro NSIS_HOOK_POSTINSTALL
  WriteRegStr HKCU "${HEAVENSGATE_MP4_KEY}" "MUIVerb" "Send to Heavensgate"
  WriteRegStr HKCU "${HEAVENSGATE_MP4_KEY}" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe"
  ; Player keeps the entry with more than 15 files selected; Windows then starts one process per file.
  WriteRegStr HKCU "${HEAVENSGATE_MP4_KEY}" "MultiSelectModel" "Player"
  WriteRegStr HKCU "${HEAVENSGATE_MP4_KEY}\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "${HEAVENSGATE_MP4_KEY}"
!macroend
