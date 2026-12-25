param($Steps,$Out)
$prof="$env:TEMP\mtp_drive"; $f="$prof\DevToolsActivePort"; Remove-Item $f -ErrorAction SilentlyContinue
$p=Start-Process "C:\Program Files\Google\Chrome\Application\chrome.exe" -PassThru -ArgumentList "--headless=new","--no-first-run","--user-data-dir=$prof","--use-angle=d3d11","--hide-scrollbars","--remote-debugging-port=0","about:blank"
try {
 for($i=0;$i -lt 60 -and -not (Test-Path $f);$i++){Start-Sleep -m 100}; Start-Sleep -m 200
 $port=(Get-Content $f)[0]
 $t=(Invoke-RestMethod "http://127.0.0.1:$port/json") | ? {$_.type -eq 'page'} | select -First 1
 $ws=New-Object Net.WebSockets.ClientWebSocket; $ct=[Threading.CancellationToken]::None
 $ws.ConnectAsync([Uri]$t.webSocketDebuggerUrl,$ct).Wait(); $script:n=0
 function Cdp($m,$a=@{}){ $script:n++; $id=$script:n
  $b=[Text.Encoding]::UTF8.GetBytes((@{id=$id;method=$m;params=$a}|ConvertTo-Json -Depth 6 -Compress))
  $ws.SendAsync((New-Object ArraySegment[byte] -ArgumentList @(,$b)),'Text',$true,$ct).Wait()
  while($true){ $ms=New-Object IO.MemoryStream; $buf=New-Object byte[] 262144
   do{ $r=$ws.ReceiveAsync((New-Object ArraySegment[byte] -ArgumentList @(,$buf)),$ct).Result; $ms.Write($buf,0,$r.Count)}while(-not $r.EndOfMessage)
   $o=[Text.Encoding]::UTF8.GetString($ms.ToArray())|ConvertFrom-Json
   if($o.method -eq 'Runtime.exceptionThrown'){Write-Output "ERREUR $($o.params.exceptionDetails.exception.description)" | Out-Host}
   if($o.method -eq 'Runtime.consoleAPICalled'){Write-Output "LOG $($o.params.args.value) $($o.params.args.description)" | Out-Host}
   if($o.id -eq $id){return $o.result} } }
 [void](Cdp 'Runtime.enable'); [void](Cdp 'Page.enable')
 foreach($l in Get-Content $Steps -Encoding UTF8){ $k,$v=$l -split ' ',2; $a=$v -split ' '
  switch($k){
   'size'{[void](Cdp 'Emulation.setDeviceMetricsOverride' @{width=[int]$a[0];height=[int]$a[1];deviceScaleFactor=1;mobile=$false})}
   'go'{[void](Cdp 'Page.navigate' @{url=$v})}
   'wait'{Start-Sleep -m ([int]$v)}
   'eval'{$r=Cdp 'Runtime.evaluate' @{expression=$v;awaitPromise=$true;returnByValue=$true}; Write-Host "EVAL $($r.result.value) $($r.exceptionDetails.exception.description)"}
   'move'{[void](Cdp 'Input.dispatchMouseEvent' @{type='mouseMoved';x=[int]$a[0];y=[int]$a[1]})}
   'down'{[void](Cdp 'Input.dispatchMouseEvent' @{type='mousePressed';button='left';buttons=1;clickCount=1;x=[int]$a[0];y=[int]$a[1]})}
   'drag'{[void](Cdp 'Input.dispatchMouseEvent' @{type='mouseMoved';button='left';buttons=1;x=[int]$a[0];y=[int]$a[1]})}
   'up'{[void](Cdp 'Input.dispatchMouseEvent' @{type='mouseReleased';button='left';clickCount=1;x=[int]$a[0];y=[int]$a[1]})}
   'type'{[void](Cdp 'Input.insertText' @{text=$v})}
   'shot'{$r=Cdp 'Page.captureScreenshot' @{format='png'}; [IO.File]::WriteAllBytes("$Out\$v.png",[Convert]::FromBase64String($r.data))}
  } }
 [void](Cdp 'Browser.close')
} finally { Start-Sleep -m 300; if(-not $p.HasExited){ taskkill /PID $p.Id /T /F | Out-Null } }
