$services = @(
    "file-api",
    "block-editor-backend",
    "drawio-backend",
    "drawio-export",
    "explorer",
    "block-editor",
    "drawio-adapter",
    "source-editor",
    "frontend"
)

& {
    foreach ($service in $services) {
        Write-Output ""
        Write-Output "========== $service (all) =========="
        docker compose exec -T $service npm audit

        Write-Output ""
        Write-Output "========== $service (production) =========="
        docker compose exec -T $service npm audit --omit=dev
    }
} 2>&1 | Tee-Object -FilePath npm-audit-report.txt