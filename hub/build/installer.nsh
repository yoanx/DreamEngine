LangString DREAMENGINE_PANEL_FAILED 2052 "DreamEngine Hub 已安装，但 After Effects 面板设置失败。请打开 Hub 设置重新运行安装器。"
LangString DREAMENGINE_PANEL_FAILED 1033 "DreamEngine Hub was installed, but the After Effects panel setup failed. Open Hub settings and rerun the installer."
LangString DREAMENGINE_AE_PERMISSION 2052 "DreamEngine 面板已安装，但 After Effects 尚未允许脚本写入文件和访问网络。请打开 After Effects → 编辑 → 首选项 → 脚本与表达式，勾选“允许脚本写入文件和访问网络”，然后完全重启 After Effects。"
LangString DREAMENGINE_AE_PERMISSION 1033 "DreamEngine was installed, but After Effects is not allowed to run scripts that write files and access the network. In After Effects, open Edit > Preferences > Scripting & Expressions, enable 'Allow Scripts to Write Files and Access Network', then restart After Effects."
LangString DREAMENGINE_UNINSTALL_FAILED 2052 "DreamEngine 已卸载，但部分面板或用户数据无法删除。请关闭 After Effects 和 DreamEngine Hub 后手动删除。"
LangString DREAMENGINE_UNINSTALL_FAILED 1033 "DreamEngine was uninstalled, but some panel or user-data files could not be removed. Close After Effects and DreamEngine Hub, then remove them manually."

!macro customInstall
  CreateDirectory "$DOCUMENTS\DreamEngine"
  FileOpen $0 "$DOCUMENTS\DreamEngine\hub-path.txt" w
  FileWrite $0 "$INSTDIR\DreamEngine Hub.exe"
  FileClose $0

  ${If} $LANGUAGE == 2052
    StrCpy $R0 "zh"
  ${Else}
    StrCpy $R0 "en"
  ${EndIf}

  DetailPrint "Installing DreamEngine CEP panel..."
  nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "$INSTDIR\resources\installer\install_dreamengine.ps1" -Source "$INSTDIR\resources\panel" -UpdateL1 -PanelLang "$R0" -Quiet'
  Pop $0
  ${If} $0 != 0
    MessageBox MB_ICONEXCLAMATION|MB_OK "$(DREAMENGINE_PANEL_FAILED)"
  ${Else}
    DetailPrint "Checking After Effects script file/network permission..."
    nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "$INSTDIR\resources\installer\check_ae_script_permission.ps1" -FailWhenDisabled -Quiet'
    Pop $1
    ${If} $1 == 2
      MessageBox MB_ICONEXCLAMATION|MB_OK "$(DREAMENGINE_AE_PERMISSION)"
    ${EndIf}
  ${EndIf}
!macroend

!macro customUnInstall
  # electron-builder 在升级时也会执行卸载器。只有真正卸载才清理用户数据。
  ${ifNot} ${isUpdated}
    DetailPrint "Removing DreamEngine panel and user data..."
    nsExec::ExecToLog 'powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "$INSTDIR\resources\installer\uninstall_dreamengine.ps1" -Quiet'
    Pop $0
    ${If} $0 != 0
      MessageBox MB_ICONEXCLAMATION|MB_OK "$(DREAMENGINE_UNINSTALL_FAILED)"
    ${EndIf}
  ${endIf}
!macroend
