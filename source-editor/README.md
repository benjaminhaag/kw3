# Source Editor

The Source Editor is a stateless React/Vite service embedded by the workspace
frontend. Explorer discovers the editor through the File API's file type
registry. The host provides the file UUID, access token and theme using the
editor message protocol. The service owns versioned CSL-style JSON validation
and editable fields. It loads and stores the file with the ordinary File API.

Valid edits save automatically using the loaded ETag. While the File API
returns HTTP 423, the editor retains the draft and retries with backoff.
A stale or restored revision stops saving and offers draft download and
explicit reload. Changes to source type retain metadata in the source JSON,
including fields outside the current form.

Use the same Compose files as the rest of kw3. The development overlay runs
Vite under `/services/source-editor/` on port 5173. The production image
serves relative frontend assets through nginx on port 80. The entrypoint
generates `config.js` from the runtime File API URL and host-origin
allowlist. Set `FILE_API_SOURCE_EDITOR_URL`, `SOURCE_EDITOR_FILE_API_URL`,
`SOURCE_EDITOR_HOST_ORIGINS` and `PROXY_SOURCE_EDITOR_PATH` as shown in
[env.example](../env.example). The production proxy can serve the image
under any configured subpath. The container health endpoint is `/health`.

Run the source model tests in the development container with
`docker compose exec -T source-editor node --test` using your usual Compose files.
The [source browser test](browser-tests/source.mjs) and the
[citation browser test](../block-editor/browser-tests/citation.mjs) use
Chromium from the `diagram-export` development container and the running
development proxy. On PowerShell, pass one script at a time to the container
using `Get-Content -Raw <script> | docker compose exec -T diagram-export node --input-type=module`.
