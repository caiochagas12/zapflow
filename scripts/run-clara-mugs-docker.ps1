param([string]$Revision='HEAD')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$sha=(git -C $root rev-parse --verify "$Revision^{commit}").Trim()
if($LASTEXITCODE -ne 0 -or $sha -notmatch '^[a-f0-9]{40}$'){throw 'Revisão Git inválida.'}
$image=(docker image inspect zapflow:ci-runner24-489cfe3 --format '{{.Id}}').Trim()
if($LASTEXITCODE -ne 0 -or $image -ne 'sha256:6dd526701d9cf509186cdd083cdf4e7fba44cf41236e7e7f4c13ce04a8097516'){throw 'Runner local não corresponde ao digest homologado.'}
$id=[Guid]::NewGuid().ToString('N').Substring(0,12)
$e=Join-Path ([IO.Path]::GetTempPath()) "clara-mugs-eval-$id"
$src=Join-Path $e 'source'
New-Item -ItemType Directory -Path $src | Out-Null
$archive=Join-Path $e 'source.tar'
git -C $root archive --format=tar -o $archive $sha
if($LASTEXITCODE -ne 0){throw 'Falha ao arquivar o commit.'}
tar.exe -xf $archive -C $src
if($LASTEXITCODE -ne 0){throw 'Falha ao extrair o commit.'}
$hash=(Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
$internal="clara-mugs-internal-$id"
$bridge="clara-mugs-relay-net-$id"
$relay="clara-mugs-relay-$id"
$internalCreated=$false; $bridgeCreated=$false; $relayCreated=$false
$exit=2
try{
  docker network create --internal $internal | Out-Null
  if($LASTEXITCODE -ne 0){throw 'Rede interna indisponível.'}; $internalCreated=$true
  docker network create $bridge | Out-Null
  if($LASTEXITCODE -ne 0){throw 'Rede dedicada do relay indisponível.'}; $bridgeCreated=$true
  docker run -d --name $relay --network $bridge --mount "type=bind,source=$src,target=/source,readonly" $image node /source/scripts/lib/clara-ollama-eval-relay.mjs | Out-Null
  if($LASTEXITCODE -ne 0){throw 'Relay local indisponível.'}; $relayCreated=$true
  docker network connect $internal $relay
  if($LASTEXITCODE -ne 0){throw 'Falha na conexão à rede interna.'}
  $obj=docker inspect $relay | ConvertFrom-Json
  $ip=$obj.NetworkSettings.Networks.$internal.IPAddress
  if($ip -notmatch '^\d{1,3}(\.\d{1,3}){3}$'){throw 'Endereço interno inválido.'}
  $test='set -eu; cp -a /source/. /app/; cd /app; node scripts/test-clara-persistent-homologation.mjs --real-mugs'
  docker run --rm --network $internal --add-host "host.docker.internal:$ip" --mount "type=bind,source=$src,target=/source,readonly" -e "ZAPFLOW_MUGS_EVAL_COMMIT=$sha" -e "ZAPFLOW_MUGS_EVAL_ARCHIVE_SHA256=$hash" $image sh -c $test 2>&1 | Tee-Object (Join-Path $e 'eval.log')
  $exit=$LASTEXITCODE
}finally{
  if($relayCreated){docker rm -f $relay | Out-Null}
  if($bridgeCreated){docker network rm $bridge | Out-Null}
  if($internalCreated){docker network rm $internal | Out-Null}
  [ordered]@{revision=$sha;archiveSha256=$hash;image=$image;exitCode=$exit;log='eval.log'} | ConvertTo-Json | Set-Content -LiteralPath (Join-Path $e 'runner-receipt.json') -Encoding utf8
  Write-Output "Evidências: $e"
}
exit $exit
