param([string]$Revision='HEAD')
$ErrorActionPreference='Stop'
$root=Split-Path -Parent $PSScriptRoot
$sha=(git -C $root rev-parse --verify "$Revision^{commit}").Trim()
if($LASTEXITCODE -ne 0 -or $sha -notmatch '^[a-f0-9]{40}$'){throw 'Invalid revision'}
$lock=(git -C $root rev-parse "${sha}:package-lock.json").Trim()
if($LASTEXITCODE -ne 0 -or $lock -ne '470401c6253c65fb6a73806412b304770888e8f8'){throw 'Unreviewed dependency lock'}
$image=(docker image inspect zapflow:ci-runner24-489cfe3 --format '{{.Id}}').Trim()
if($LASTEXITCODE -ne 0 -or $image -ne 'sha256:6dd526701d9cf509186cdd083cdf4e7fba44cf41236e7e7f4c13ce04a8097516'){throw 'Unreviewed runner image'}
$id=[Guid]::NewGuid().ToString('N').Substring(0,12)
$dir=Join-Path ([IO.Path]::GetTempPath()) "clara-payments-eval-$id"
$src=Join-Path $dir 'source'
New-Item -ItemType Directory -Path $src | Out-Null
$archive=Join-Path $dir 'source.tar'
git -C $root archive --format=tar -o $archive $sha
if($LASTEXITCODE -ne 0){throw 'Archive failed'}
tar.exe -xf $archive -C $src
if($LASTEXITCODE -ne 0){throw 'Extract failed'}
$hash=(Get-FileHash -LiteralPath $archive -Algorithm SHA256).Hash.ToLowerInvariant()
$results=@()
$prep='set -eu; mkdir /eval; cp -a /source/. /eval/; ln -s /app/node_modules /eval/node_modules; cd /eval; '
try{
  foreach($kind in 'pix','asaas'){
    $volume="clara-payments-$kind-$id"
    if((docker volume ls -q) -contains $volume){throw 'Unexpected existing volume'}
    docker volume create --label "zapflow.eval=$id" $volume | Out-Null
    if($LASTEXITCODE -ne 0){throw 'Volume creation failed'}
    try{
      $test=if($kind -eq 'pix'){'scripts/test-clara-pix-homologation.mjs'}else{'scripts/test-clara-asaas-sandbox.mjs'}
      foreach($phase in 'first','restart','visual'){
        $out=Join-Path $dir "$kind-$phase"
        New-Item -ItemType Directory -Path $out | Out-Null
        $data="/tmp/clara-homologation-eval-$kind-$id"
        $options=@()
        if($phase -eq 'visual'){
          $data="/tmp/zapflow-clara-$kind-visual-$id/data"
          $mode=$kind.ToUpperInvariant()
          $options=@('-e','HOST=127.0.0.1','-e','PORT=4197','-e','ZAPFLOW_SEED_EXAMPLES=0','-e','ZAPFLOW_CLARA_HOMOLOGATION_UNIT=uni_clara_fixture','-e',"ZAPFLOW_CLARA_${mode}_E2E_FIXTURE=1",'-e',"ZAPFLOW_CLARA_${mode}_E2E_URL=http://127.0.0.1:4197",'-e',"ZAPFLOW_CLARA_${mode}_E2E_OUT=/proof")
          $start=if($kind -eq 'asaas'){'node --import ./scripts/lib/asaas-sandbox-fixture.mjs server/index.mjs'}else{'node server/index.mjs'}
          $cmd=$prep+'NODE_ENV=production npm run build; '+$start+' > /proof/server.log 2>&1 & pid=$!; '+ 'trap ''kill -TERM "$pid" 2>/dev/null || true; wait "$pid" || true'' EXIT; ok=0; for i in $(seq 1 30); do if node -e ''fetch("http://127.0.0.1:4197/api/auth/status").then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))''; then ok=1; break; fi; sleep 1; done; test "$ok" = 1; npm run e2e:clara-'+$kind
        }else{
          $cmd=$prep+'node '+$test
          if($phase -eq 'restart'){$cmd+=' --verify-restart'}
        }
        $log=Join-Path $out 'run.log'
        docker run --rm --network none --mount "type=bind,source=$src,target=/source,readonly" --mount "type=volume,source=$volume,target=$data" --mount "type=bind,source=$out,target=/proof" -e NODE_ENV=test -e "ZAPFLOW_DATA_DIR=$data" @options --entrypoint sh $image -c $cmd 2>&1 | Tee-Object -FilePath $log
        $rc=$LASTEXITCODE
        $results+=@{payment=$kind;phase=$phase;exitCode=$rc;logSha256=(Get-FileHash -LiteralPath $log).Hash.ToLowerInvariant()}
        if($rc -ne 0){throw "$kind $phase failed"}
      }
    }finally{
      $label=docker volume inspect $volume --format '{{index .Labels "zapflow.eval"}}'
      if($LASTEXITCODE -eq 0 -and $label -eq $id){docker volume rm $volume | Out-Null}
    }
  }
}finally{
  [ordered]@{revision=$sha;archiveSha256=$hash;image=$image;results=$results;passed=@($results|Where-Object exitCode -eq 0).Count;planned=6} | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath (Join-Path $dir 'runner-receipt.json') -Encoding utf8
  Write-Output "Evidence: $dir"
}
if($results.Count -ne 6){exit 1}
Write-Output 'PASS: 6/6 isolated Pix/card payment, restart, and visual stages.'
