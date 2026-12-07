' Starts scripts\keep-running.ps1 fully hidden and detached (used by the MarketingHub-KeepRunning login task).
' If it is already running, the script notices (single-instance lock) and exits straight away.
Set sh = CreateObject("WScript.Shell")
dir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)
sh.CurrentDirectory = CreateObject("Scripting.FileSystemObject").GetParentFolderName(dir)
sh.Run "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File """ & dir & "\keep-running.ps1""", 0, False
