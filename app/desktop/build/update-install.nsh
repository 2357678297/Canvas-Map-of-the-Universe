; Check the actual installation, never terminate a different build with the same name.
!macro customCheckAppRunning
  ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
    Push $0
    studioCheckRunning:
    ClearErrors
    FileOpen $0 "$INSTDIR\${APP_EXECUTABLE_FILENAME}" a
    ${If} ${Errors}
      MessageBox MB_RETRYCANCEL|MB_ICONEXCLAMATION "请保存工作并退出 ${PRODUCT_NAME} 后重试。" /SD IDCANCEL IDRETRY studioCheckRunning
      SetErrorLevel 2
      Quit
    ${EndIf}
    FileClose $0
    Pop $0
  ${EndIf}
!macroend

; electron-builder keeps the last NSIS installer under the current user's local app data.
!macro customInstall
  ${StdUtils.HashFile} $1 "SHA2-256" "$EXEPATH"
  FileOpen $0 "$INSTDIR\resources\studio-install.txt" w
  FileWrite $0 "${VERSION}|$installMode|${APP_INSTALLER_STORE_FILE}|$1"
  FileClose $0
!macroend
