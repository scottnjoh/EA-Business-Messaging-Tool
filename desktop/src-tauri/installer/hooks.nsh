; Runs at the end of every install and update.
;
; Windows remembers the picture of a desktop icon and keeps showing the old one after an
; update, even when the app itself has a new icon. So the shortcuts point at an icon file
; whose name Windows hasn't seen before, and Windows is told to draw its icons again.
; When the logo changes again, give the file a new name here and in tauri.conf.json.
!define EA_ICON "ea-meet-stripes.ico"

!macro EaFreshIcon LNK
  ${If} ${FileExists} "${LNK}"
    !insertmacro IsShortcutTarget "${LNK}" "$INSTDIR\${MAINBINARYNAME}.exe"
    Pop $ShortcutTargetMatches
    ${If} $ShortcutTargetMatches = 1
      CreateShortcut "${LNK}" "$INSTDIR\${MAINBINARYNAME}.exe" "" "$INSTDIR\${EA_ICON}" 0
      !insertmacro SetLnkAppUserModelId "${LNK}"
    ${EndIf}
  ${EndIf}
!macroend

!macro NSIS_HOOK_POSTINSTALL
  !insertmacro EaFreshIcon "$DESKTOP\${PRODUCTNAME}.lnk"
  !insertmacro EaFreshIcon "$SMPROGRAMS\${PRODUCTNAME}.lnk"
  ; SHCNE_ASSOCCHANGED: Explorer reloads its icons without signing out.
  System::Call 'shell32::SHChangeNotify(i 0x08000000, i 0, p 0, p 0)'
!macroend
