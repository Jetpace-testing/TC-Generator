' Starts the TC Generator server in the background with no window.
' A shortcut to this file in the Windows Startup folder runs it at every sign-in.
' Output goes to server.log next to this file.
Set fso = CreateObject("Scripting.FileSystemObject")
dir = fso.GetParentFolderName(WScript.ScriptFullName)
Set sh = CreateObject("WScript.Shell")
sh.CurrentDirectory = dir
sh.Run "cmd /c node server.js >> """ & dir & "\server.log"" 2>&1", 0, False
