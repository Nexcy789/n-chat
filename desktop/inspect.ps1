param([int]$Web,[int]$Admin,[int]$Tts,[int]$Paint,[string]$DshBin)
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [System.Text.UTF8Encoding]::new($false)
$ports = @($Web,$Admin,$Tts,$Paint)
$connections = [System.Net.NetworkInformation.IPGlobalProperties]::GetIPGlobalProperties().GetActiveTcpListeners()
$present = @($connections | Where-Object { $_.Port -in $ports } | ForEach-Object { $_.Port } | Sort-Object -Unique)
$owners = @{}
if ($present.Count) {
  $lines = & "$env:SystemRoot\System32\netstat.exe" -ano -p tcp
  foreach ($line in $lines) {
    $fields = $line.Trim() -split '\s+'
    if ($fields.Count -eq 5 -and $fields[3] -eq 'LISTENING' -and $fields[1] -match ':(\d+)$') {
      $portNumber = [int]$Matches[1]
      if ($portNumber -in $ports) { $owners["$portNumber"] = [int]$fields[4] }
    }
  }
}
$items = @()
$filter = "Name='node.exe' OR Name='breeze-server.exe' OR Name='msedge.exe'"
foreach($proc in Get-CimInstance Win32_Process -Filter $filter){
  $command = [string]$proc.CommandLine
  $normalized = $command.Replace('/','\')
  $isCore = $proc.Name -eq 'node.exe' -and $normalized.IndexOf($DshBin.Replace('/','\'),[StringComparison]::OrdinalIgnoreCase) -ge 0 -and $command -match '\s+group\s'
  $isPaint = $proc.Name -eq 'msedge.exe' -and $command -match "--remote-debugging-port=$Paint\b" -and $command -match '--headless' -and $command -notmatch '--type='
  $isVoice = $proc.Name -eq 'breeze-server.exe' -and $command -match "--port\s+$Tts\b"
  if (!$isCore -and !$isPaint -and !$isVoice -and $proc.ProcessId -notin $owners.Values) { continue }
  $kind=if($isCore){'core'}elseif($isPaint){'paint'}elseif($isVoice){'voice'}else{'unknown'}
  $items += @{ pid=[int]$proc.ProcessId; kind=$kind; exe=$proc.ExecutablePath; since=([DateTimeOffset]$proc.CreationDate).ToUnixTimeMilliseconds(); ram=[math]::Round($proc.WorkingSetSize/1mb); ticks=([long]$proc.KernelModeTime+[long]$proc.UserModeTime)/10000 }
}
@{ports=$present;owners=$owners;items=$items}|ConvertTo-Json -Depth 4 -Compress

