; Phones connect to this computer, so Windows Firewall has to let them in.
; Only devices on the same local network are allowed.
!macro customInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Synkro"'
  Pop $0
  nsExec::Exec 'netsh advfirewall firewall add rule name="Synkro" dir=in action=allow protocol=TCP program="$INSTDIR\${APP_EXECUTABLE_FILENAME}" remoteip=localsubnet profile=any'
  Pop $0
!macroend

!macro customUnInstall
  nsExec::Exec 'netsh advfirewall firewall delete rule name="Synkro"'
  Pop $0
!macroend
