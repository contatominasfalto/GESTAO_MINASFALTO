[CmdletBinding()]
param(
    [Parameter(Mandatory)]
    [ValidatePattern('^[A-Za-z_][A-Za-z0-9_]*$')]
    [string] $Database,
    [ValidatePattern('^[A-Za-z0-9_@.-]+$')]
    [string] $User = 'root',
    [ValidateRange(1, 65535)]
    [int] $Port = 3306,
    [Parameter(Mandatory)]
    [string] $MysqlBin,
    [Parameter(Mandatory)]
    [string] $BackupDirectory,
    [switch] $Apply
)

$ErrorActionPreference = 'Stop'
$mysql = Join-Path $MysqlBin 'mysql.exe'
$dump = Join-Path $MysqlBin 'mysqldump.exe'
foreach ($program in @($mysql, $dump)) {
    if (-not (Test-Path -LiteralPath $program -PathType Leaf)) { throw "Executável não encontrado: $program" }
}
$tables = @(
    'compras_orcamento_ofertas', 'compras_orcamento_itens', 'compras_orcamentos',
    'compras_importacao_celulas', 'compras_importacoes', 'compras_materiais',
    'compras_fornecedores', 'compras_objetos_cotacao', 'compras_veiculos_equipamentos'
)
$connection = @('--protocol=TCP', '--host=127.0.0.1', "--port=$Port", "--user=$User", '--default-character-set=utf8mb4')
$queryOptions = $connection + @('--batch', '--skip-column-names', '--raw')
$restoreSchema = 'cotacao_verificacao_' + [guid]::NewGuid().ToString('N')
$restoreSchemaCreated = $false
$previousPassword = $env:MYSQL_PWD

function Invoke-DatabaseQuery([string] $Sql) {
    $result = & $mysql @queryOptions "--execute=$Sql"
    if ($LASTEXITCODE -ne 0) { throw 'O MySQL recusou a operação.' }
    return $result
}

function Get-TableChecksums([string] $Schema, [string[]] $TableNames) {
    $qualified = ($TableNames | ForEach-Object { "$Schema.$_" }) -join ','
    $checksums = @(Invoke-DatabaseQuery "CHECKSUM TABLE $qualified EXTENDED")
    if ($checksums.Count -ne $TableNames.Count -or @($checksums | Where-Object { $_ -notmatch '\t\d+$' }).Count -gt 0) {
        throw "Não foi possível verificar todos os dados de $Schema."
    }
    return $checksums | ForEach-Object { $_.Substring($_.IndexOf('.') + 1) }
}

try {
    $password = Read-Host "Senha do MySQL de $User" -AsSecureString
    $env:MYSQL_PWD = [System.Net.NetworkCredential]::new('', $password).Password
    Write-Host "MySQL: $(Invoke-DatabaseQuery 'SELECT @@hostname, @@port, VERSION()') | Banco: $Database"
    if (-not (Invoke-DatabaseQuery "SELECT SCHEMA_NAME FROM information_schema.SCHEMATA WHERE SCHEMA_NAME='$Database'")) {
        throw 'Banco inexistente ou sem visibilidade para a conta informada.'
    }
    $existing = @(Invoke-DatabaseQuery "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA='$Database' AND LEFT(TABLE_NAME,8)='compras_'")
    if ($existing.Count -eq 0) {
        Write-Host 'Nenhuma tabela de cotação encontrada.'
        return
    }
    if (@($existing | Where-Object { $_ -notin $tables }).Count -gt 0) {
        throw 'Há tabelas de cotação fora da lista conhecida. Revise o inventário antes de continuar.'
    }
    $ordered = @($tables | Where-Object { $_ -in $existing })
    $tableList = ($ordered | ForEach-Object { "'$_'" }) -join ','
    $external = @(Invoke-DatabaseQuery "SELECT CONCAT(TABLE_SCHEMA,'.',TABLE_NAME) FROM information_schema.KEY_COLUMN_USAGE WHERE REFERENCED_TABLE_SCHEMA='$Database' AND REFERENCED_TABLE_NAME IN ($tableList) AND (TABLE_SCHEMA<>'$Database' OR TABLE_NAME NOT IN ($tableList))")
    if ($external.Count -gt 0) { throw ('Existem dependências externas: ' + ($external -join ', ')) }

    $directory = New-Item -ItemType Directory -Path $BackupDirectory -Force
    $backup = Join-Path $directory.FullName "cotacao-$Database-$(Get-Date -Format yyyyMMdd-HHmmss)-$($restoreSchema.Substring(20, 8)).sql"
    & $dump @connection --single-transaction --skip-lock-tables --no-tablespaces --set-gtid-purged=OFF "--result-file=$backup" $Database @ordered
    if ($LASTEXITCODE -ne 0 -or -not (Test-Path -LiteralPath $backup) -or (Get-Item -LiteralPath $backup).Length -eq 0) {
        throw 'O backup não foi concluído.'
    }
    Write-Host "Backup: $backup"
    Write-Host "SHA256: $((Get-FileHash -LiteralPath $backup -Algorithm SHA256).Hash)"

    Invoke-DatabaseQuery "CREATE DATABASE $restoreSchema CHARACTER SET utf8mb4" | Out-Null
    $restoreSchemaCreated = $true
    $restore = Start-Process -FilePath $mysql -ArgumentList ($connection + @($restoreSchema)) -RedirectStandardInput $backup -WindowStyle Hidden -Wait -PassThru
    if ($restore.ExitCode -ne 0) { throw 'Não foi possível restaurar o backup para conferência.' }
    $original = @(Get-TableChecksums $Database $ordered)
    $restored = @(Get-TableChecksums $restoreSchema $ordered)
    if (Compare-Object $original $restored) { throw 'O backup restaurado diverge do banco de origem.' }

    $restoreTables = ($ordered | ForEach-Object { "$restoreSchema.$_" }) -join ','
    Invoke-DatabaseQuery "DROP TABLE $restoreTables" | Out-Null
    Write-Host 'Restauração, conteúdo e ordem de exclusão verificados na base descartável.'
    if ($Apply) {
        $qualified = ($ordered | ForEach-Object { "$Database.$_" }) -join ','
        Invoke-DatabaseQuery "DROP TABLE $qualified" | Out-Null
        $remaining = @(Invoke-DatabaseQuery "SELECT TABLE_NAME FROM information_schema.TABLES WHERE TABLE_SCHEMA='$Database' AND TABLE_NAME IN ($tableList)")
        if ($remaining.Count -ne 0) { throw 'A exclusão das tabelas não foi confirmada.' }
        Write-Host "$($ordered.Count) tabelas removidas. Backup mantido em $backup."
    } else {
        Write-Host 'A conferência foi concluída. Aplique somente após publicar a versão sem o módulo.'
    }
} finally {
    try {
        if ($restoreSchemaCreated) { Invoke-DatabaseQuery "DROP DATABASE $restoreSchema" | Out-Null }
    } finally {
        $env:MYSQL_PWD = $previousPassword
        if ($password) { $password.Dispose() }
    }
}
