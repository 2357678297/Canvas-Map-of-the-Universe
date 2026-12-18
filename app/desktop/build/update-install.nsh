!ifndef BUILD_UNINSTALLER
!macro customHeader
  Var studioUserDir
  Var studioMachineDir
  Var studioOldDir
  Var studioSilent
  Function StudioRestoreDir
    !insertmacro GetDParameter $R0
    StrCpy $studioOldDir $studioUserDir
    ${If} $installMode == "all"
      StrCpy $studioOldDir $studioMachineDir
    ${EndIf}
    ${If} $R0 != ""
      StrCpy $INSTDIR $R0
    ${ElseIf} $studioOldDir != ""
      StrCpy $INSTDIR $studioOldDir
    ${EndIf}
  FunctionEnd
  Function StudioBeforeCopy
    ${If} $INSTDIR != $studioOldDir
      Call instFilesPre
    ${EndIf}
    Call StudioCheckTarget
  FunctionEnd
  Function StudioCheckTarget
    ${If} ${FileExists} "$INSTDIR\${APP_EXECUTABLE_FILENAME}"
      StrCpy $0 3
      ExecWait '"$PLUGINSDIR\SetupCheck.exe" "${APP_EXECUTABLE_FILENAME}" check "$INSTDIR" $studioSilent' $0
      ${If} $0 != 0
        SetErrorLevel 2
        Quit
      ${EndIf}
    ${EndIf}
  FunctionEnd
!macroend

; The scope page recalculates INSTDIR after .onInit. Restore the matching scope again on leave.
!macro customWelcomePage
  !define MUI_PAGE_CUSTOMFUNCTION_LEAVE StudioRestoreDir
!macroend
!macro customPageAfterChangeDir
  !undef MUI_PAGE_CUSTOMFUNCTION_PRE
  !define MUI_PAGE_CUSTOMFUNCTION_PRE StudioBeforeCopy
!macroend
!macro customInit
  InitPluginsDir
  File /oname=$PLUGINSDIR\SetupCheck.exe "${PROJECT_DIR}\runtime\SetupCheck.exe"
  StrCpy $studioSilent "normal"
  ${If} ${Silent}
    StrCpy $studioSilent "silent"
  ${EndIf}
  StrCpy $1 "outer"
  ${If} ${UAC_IsInnerInstance}
    StrCpy $1 "inner"
  ${EndIf}
  StrCpy $0 3
  ExecWait '"$PLUGINSDIR\SetupCheck.exe" "${APP_EXECUTABLE_FILENAME}" "${INSTALL_REGISTRY_KEY}" "${UNINSTALL_REGISTRY_KEY}" $studioSilent $1' $0
  ${If} $0 != 0
    SetErrorLevel 2
    Quit
  ${EndIf}
  ReadINIStr $studioUserDir "$PLUGINSDIR\location.ini" Install User
  ReadINIStr $studioMachineDir "$PLUGINSDIR\location.ini" Install Machine
  ${If} $studioMachineDir != ""
  ${AndIf} $studioUserDir == ""
  ${AndIfNot} ${isForCurrentUser}
    !insertmacro setInstallModePerAllUsers
  ${EndIf}
  Call StudioRestoreDir
!macroend
!endif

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
