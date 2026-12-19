Option Explicit

Dim shell, files, server, command
If WScript.Arguments.Count <> 1 Then WScript.Quit 2

Set shell = CreateObject("WScript.Shell")
Set files = CreateObject("Scripting.FileSystemObject")
server = files.BuildPath(files.GetParentFolderName(WScript.ScriptFullName), "server.mjs")
command = Chr(34) & WScript.Arguments(0) & Chr(34) & " " & Chr(34) & server & Chr(34)

' Keep the scheduled task active until Node exits and return its exit code.
WScript.Quit shell.Run(command, 0, True)
