; "Send to Heavensgate" on the right-click menu of .mp4 and .mkv files, for this User only (spec: Right-click menu).
!macro HEAVENSGATE_ADD_MENU EXT
  !define /redef HEAVENSGATE_KEY "Software\Classes\SystemFileAssociations\${EXT}\shell\Heavensgate"
  WriteRegStr HKCU "${HEAVENSGATE_KEY}" "MUIVerb" "Send to Heavensgate"
  WriteRegStr HKCU "${HEAVENSGATE_KEY}" "Icon" "$INSTDIR\${MAINBINARYNAME}.exe"
  ; Player keeps the entry with more than 15 files selected; Windows then starts one process per file.
  WriteRegStr HKCU "${HEAVENSGATE_KEY}" "MultiSelectModel" "Player"
  WriteRegStr HKCU "${HEAVENSGATE_KEY}\command" "" '"$INSTDIR\${MAINBINARYNAME}.exe" "%1"'
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro HEAVENSGATE_ADD_MENU ".mp4"
  !insertmacro HEAVENSGATE_ADD_MENU ".mkv"
!macroend

!macro NSIS_HOOK_POSTUNINSTALL
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.mp4\shell\Heavensgate"
  DeleteRegKey HKCU "Software\Classes\SystemFileAssociations\.mkv\shell\Heavensgate"
!macroend
