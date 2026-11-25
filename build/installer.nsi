; Maypen Mail — Windows installer (per-user, no admin rights needed)
Unicode true
ManifestDPIAware true
SetCompressor /SOLID lzma
SetCompressorDictSize 64
RequestExecutionLevel user

!define APPNAME "Maypen Mail"
!define COMPANY "Maypen Cybersecurity"
!define APPID "net.maypencs.mail"
!define EXE "Maypen Mail.exe"
!define UNKEY "Software\Microsoft\Windows\CurrentVersion\Uninstall\${APPID}"
!ifndef VERSION
  !define VERSION "1.0.0"
!endif
!ifndef SRC
  !define SRC "..\dist\win-unpacked"
!endif
!ifndef OUTFILE
  !define OUTFILE "..\dist\Maypen Mail Setup ${VERSION}.exe"
!endif
!addplugindir /x86-unicode "${PLUGINDIR}"

Name "${APPNAME}"
OutFile "${OUTFILE}"
InstallDir "$LOCALAPPDATA\Programs\${APPNAME}"
InstallDirRegKey HKCU "Software\${COMPANY}\${APPNAME}" "InstallDir"
BrandingText "${COMPANY} · maypencs.net"
ShowInstDetails nevershow
ShowUninstDetails nevershow

VIProductVersion "${VERSION}.0"
VIAddVersionKey "ProductName" "${APPNAME}"
VIAddVersionKey "CompanyName" "${COMPANY}"
VIAddVersionKey "FileDescription" "${APPNAME} Setup"
VIAddVersionKey "FileVersion" "${VERSION}"
VIAddVersionKey "ProductVersion" "${VERSION}"
VIAddVersionKey "LegalCopyright" "Copyright (c) 2026 ${COMPANY}"

!include "MUI2.nsh"
!include "FileFunc.nsh"
!include "LogicLib.nsh"

!define MUI_ICON "..\assets\icon.ico"
!define MUI_UNICON "..\assets\icon.ico"
!define MUI_WELCOMEFINISHPAGE_BITMAP "..\assets\installer-sidebar.bmp"
!define MUI_UNWELCOMEFINISHPAGE_BITMAP "..\assets\installer-sidebar.bmp"
!define MUI_HEADERIMAGE
!define MUI_HEADERIMAGE_RIGHT
!define MUI_HEADERIMAGE_BITMAP "..\assets\installer-header.bmp"
!define MUI_ABORTWARNING
!define MUI_BGCOLOR "FFFFFF"

!define MUI_WELCOMEPAGE_TITLE "Welcome to ${APPNAME}"
!define MUI_WELCOMEPAGE_TEXT "Secure, security-first email for Windows by ${COMPANY}.$\r$\n$\r$\nMaypen Shield checks every message for spoofing, lookalike domains, deceptive links and dangerous attachments, and blocks tracking pixels by default.$\r$\n$\r$\nNo administrator rights are required. Click Next to continue."
!insertmacro MUI_PAGE_WELCOME
!insertmacro MUI_PAGE_DIRECTORY
Page custom OptionsPage OptionsLeave
!insertmacro MUI_PAGE_INSTFILES
!define MUI_FINISHPAGE_RUN "$INSTDIR\${EXE}"
!define MUI_FINISHPAGE_RUN_TEXT "Launch ${APPNAME}"
!define MUI_FINISHPAGE_LINK "maypencs.net"
!define MUI_FINISHPAGE_LINK_LOCATION "https://maypencs.net"
!insertmacro MUI_PAGE_FINISH

!insertmacro MUI_UNPAGE_CONFIRM
!insertmacro MUI_UNPAGE_INSTFILES
!insertmacro MUI_LANGUAGE "English"

!include "nsDialogs.nsh"
Var Dlg
Var ChkDesktop
Var ChkMailto
Var ChkStartup
Var OptDesktop
Var OptMailto
Var OptStartup

Function .onInit
  StrCpy $OptDesktop 1
  StrCpy $OptMailto 1
  StrCpy $OptStartup 0
FunctionEnd

Function OptionsPage
  !insertmacro MUI_HEADER_TEXT "Options" "Choose how ${APPNAME} fits into Windows."
  nsDialogs::Create 1018
  Pop $Dlg
  ${NSD_CreateCheckbox} 0 10u 100% 12u "Create a desktop shortcut"
  Pop $ChkDesktop
  ${NSD_SetState} $ChkDesktop $OptDesktop
  ${NSD_CreateCheckbox} 0 30u 100% 12u "Register as an email app for mailto: links (choose it in Settings > Default apps)"
  Pop $ChkMailto
  ${NSD_SetState} $ChkMailto $OptMailto
  ${NSD_CreateCheckbox} 0 50u 100% 12u "Start ${APPNAME} in the system tray when I sign in to Windows"
  Pop $ChkStartup
  ${NSD_SetState} $ChkStartup $OptStartup
  nsDialogs::Show
FunctionEnd

Function OptionsLeave
  ${NSD_GetState} $ChkDesktop $OptDesktop
  ${NSD_GetState} $ChkMailto $OptMailto
  ${NSD_GetState} $ChkStartup $OptStartup
FunctionEnd

!macro CloseApp
  nsExec::Exec 'taskkill /F /T /IM "${EXE}"'
  Pop $0
  Sleep 600
!macroend

Section "Install"
  !insertmacro CloseApp
  SetOutPath "$INSTDIR"
  ; remove files from a previous version, keep user data (stored in %APPDATA%)
  RMDir /r "$INSTDIR\resources"
  RMDir /r "$INSTDIR\locales"
  File /r "${SRC}\*.*"
  WriteUninstaller "$INSTDIR\Uninstall ${APPNAME}.exe"

  ; Start Menu shortcut with AppUserModelID (required for Windows toast notifications)
  CreateShortCut "$SMPROGRAMS\${APPNAME}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0 SW_SHOWNORMAL "" "${APPNAME} — secure email by ${COMPANY}"
  WinShell::SetLnkAUMI "$SMPROGRAMS\${APPNAME}.lnk" "${APPID}"
  ${If} $OptDesktop == ${BST_CHECKED}
    CreateShortCut "$DESKTOP\${APPNAME}.lnk" "$INSTDIR\${EXE}" "" "$INSTDIR\${EXE}" 0
    WinShell::SetLnkAUMI "$DESKTOP\${APPNAME}.lnk" "${APPID}"
  ${EndIf}

  ${If} $OptStartup == ${BST_CHECKED}
    WriteRegStr HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APPNAME}" '"$INSTDIR\${EXE}" --hidden'
  ${EndIf}

  ${If} $OptMailto == ${BST_CHECKED}
    WriteRegStr HKCU "Software\Classes\MaypenMail.mailto" "" "URL:MailTo Protocol"
    WriteRegStr HKCU "Software\Classes\MaypenMail.mailto" "URL Protocol" ""
    WriteRegStr HKCU "Software\Classes\MaypenMail.mailto\DefaultIcon" "" '"$INSTDIR\${EXE}",0'
    WriteRegStr HKCU "Software\Classes\MaypenMail.mailto\shell\open\command" "" '"$INSTDIR\${EXE}" "%1"'
    WriteRegStr HKCU "Software\Clients\Mail\${APPNAME}" "" "${APPNAME}"
    WriteRegStr HKCU "Software\Clients\Mail\${APPNAME}\Capabilities" "ApplicationName" "${APPNAME}"
    WriteRegStr HKCU "Software\Clients\Mail\${APPNAME}\Capabilities" "ApplicationDescription" "Secure email by ${COMPANY}"
    WriteRegStr HKCU "Software\Clients\Mail\${APPNAME}\Capabilities" "ApplicationIcon" '"$INSTDIR\${EXE}",0'
    WriteRegStr HKCU "Software\Clients\Mail\${APPNAME}\Capabilities\URLAssociations" "mailto" "MaypenMail.mailto"
    WriteRegStr HKCU "Software\RegisteredApplications" "${APPNAME}" "Software\Clients\Mail\${APPNAME}\Capabilities"
  ${EndIf}

  ; Add/Remove Programs entry
  WriteRegStr HKCU "Software\${COMPANY}\${APPNAME}" "InstallDir" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "DisplayName" "${APPNAME}"
  WriteRegStr HKCU "${UNKEY}" "DisplayVersion" "${VERSION}"
  WriteRegStr HKCU "${UNKEY}" "Publisher" "${COMPANY}"
  WriteRegStr HKCU "${UNKEY}" "URLInfoAbout" "https://maypencs.net"
  WriteRegStr HKCU "${UNKEY}" "DisplayIcon" '"$INSTDIR\${EXE}",0'
  WriteRegStr HKCU "${UNKEY}" "InstallLocation" "$INSTDIR"
  WriteRegStr HKCU "${UNKEY}" "UninstallString" '"$INSTDIR\Uninstall ${APPNAME}.exe"'
  WriteRegStr HKCU "${UNKEY}" "QuietUninstallString" '"$INSTDIR\Uninstall ${APPNAME}.exe" /S'
  WriteRegDWORD HKCU "${UNKEY}" "NoModify" 1
  WriteRegDWORD HKCU "${UNKEY}" "NoRepair" 1
  ${GetSize} "$INSTDIR" "/S=0K" $0 $1 $2
  IntFmt $0 "0x%08X" $0
  WriteRegDWORD HKCU "${UNKEY}" "EstimatedSize" "$0"
SectionEnd

Section "Uninstall"
  !insertmacro CloseApp
  Delete "$SMPROGRAMS\${APPNAME}.lnk"
  Delete "$DESKTOP\${APPNAME}.lnk"
  RMDir /r "$INSTDIR"
  DeleteRegKey HKCU "${UNKEY}"
  DeleteRegKey HKCU "Software\${COMPANY}\${APPNAME}"
  DeleteRegKey /ifempty HKCU "Software\${COMPANY}"
  DeleteRegValue HKCU "Software\Microsoft\Windows\CurrentVersion\Run" "${APPNAME}"
  DeleteRegKey HKCU "Software\Classes\MaypenMail.mailto"
  DeleteRegKey HKCU "Software\Clients\Mail\${APPNAME}"
  DeleteRegValue HKCU "Software\RegisteredApplications" "${APPNAME}"
  ; Your accounts and settings in %APPDATA%\Maypen Mail are kept, so a reinstall picks up where you left off.
SectionEnd
