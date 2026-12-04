' Start the Windows development environment without a console window.
Option Explicit
Dim shell, fso, scriptDir, repo, dataDir, logFile, command, exitCode
Dim service, processes, process, exePath, existingPid, appCommand
Set shell = CreateObject("WScript.Shell")
Set fso = CreateObject("Scripting.FileSystemObject")
scriptDir = fso.GetParentFolderName(WScript.ScriptFullName)
repo = fso.GetParentFolderName(scriptDir)
shell.CurrentDirectory = repo
exePath = LCase(fso.BuildPath(repo, "node_modules\electron\dist\electron.exe"))

' If this checkout's dev window is already running, focus it rather than
' starting another build and a second watcher against the same output.
existingPid = 0
Set appCommand = New RegExp
appCommand.Pattern = "electron\.exe""?\s+\.(\s|$)"
appCommand.IgnoreCase = True
On Error Resume Next
Set service = GetObject("winmgmts:\\.\root\cimv2")
Set processes = service.ExecQuery("SELECT ProcessId, ExecutablePath, CommandLine FROM Win32_Process WHERE Name='electron.exe'")
If Err.Number = 0 Then
  For Each process In processes
    If Not IsNull(process.ExecutablePath) And Not IsNull(process.CommandLine) Then
      If LCase(process.ExecutablePath) = exePath And appCommand.Test(process.CommandLine) And _
         InStr(1, process.CommandLine, "--type=", vbTextCompare) = 0 Then
        existingPid = process.ProcessId
        Exit For
      End If
    End If
  Next
End If
Err.Clear
On Error GoTo 0
If existingPid <> 0 Then
  shell.AppActivate existingPid
  WScript.Quit 0
End If

dataDir = fso.BuildPath(repo, ".dev-data")
On Error Resume Next
If Not fso.FolderExists(dataDir) Then fso.CreateFolder dataDir
If Err.Number <> 0 Then
  MsgBox "Cannot create the development log directory: " & dataDir & vbCrLf & Err.Description, vbCritical, "Haish Dev"
  WScript.Quit 1
End If
On Error GoTo 0
logFile = fso.BuildPath(dataDir, "launcher.log")
' The batch file keeps npm and the watcher in the foreground; WSH hides its
' console and waits for it so failures are reported and output goes to a log.
command = "cmd.exe /d /s /c " & Chr(34) & Chr(34) & fso.BuildPath(scriptDir, "launch-dev-windows.cmd") & Chr(34) & " >> " & Chr(34) & logFile & Chr(34) & " 2>&1" & Chr(34)
On Error Resume Next
exitCode = shell.Run(command, 0, True)
If Err.Number <> 0 Then
  MsgBox "Unable to start Haish Dev: " & Err.Description, vbCritical, "Haish Dev"
  WScript.Quit 1
End If
On Error GoTo 0
If exitCode <> 0 Then
  MsgBox "Haish Dev stopped with exit code " & exitCode & "." & vbCrLf & "See the log: " & logFile, vbExclamation, "Haish Dev"
End If
WScript.Quit exitCode
