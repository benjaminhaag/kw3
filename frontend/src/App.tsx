import { useEffect, useRef } from 'react'

import './App.css'

const FILE_API_URL = 'http://localhost:3001';
const DRAWIO_URL = 'http://localhost:8080';
const FILE_ID = 'poc-document-1';

function App() {

  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {

    const handleMessage = async (event: MessageEvent) => {
      if (
        event.origin !== DRAWIO_URL ||
        event.source !== iframeRef.current?.contentWindow
      ) {
        return;
      }

      const message = JSON.parse(event.data);

      if (message.event === 'configure') {
        const response = {
          action: "configure",
          config: {
            override: true,
            defaultVertexStyle: {
              fillColor: "#dae8fc",
              strokeColor: "#6c8ebf",
              rounded: "1"
            },
          }
        };

        (event.source as Window).postMessage(
          JSON.stringify(response),
          event.origin
        );
      }
      else if (message.event === 'init') {
        try {
          const res = await fetch(
            `${FILE_API_URL}/files/${FILE_ID}/content`
          );

          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }

          const header = res.headers.get('X-File-Descriptor');

          if (!header) {
            throw new Error('Missing file descriptor');
          }

          const descriptor = JSON.parse(
            decodeURIComponent(header)
          );

          const xml = await res.text();

          const response = {
            action: "load",
            xml,
            fileApiDescriptor: descriptor,
            autosave: false,
            diffSync: false,
          };

          (event.source as Window).postMessage(
            JSON.stringify(response),
            event.origin
          );
        }
        catch (error) {
          console.error("Failed to load file", error);
        }
      }
      else {
        console.error(`Unknown event: ${message.event}`);
        console.log(message);
      }
    };

    window.addEventListener('message', handleMessage);

    return () => {
      window.removeEventListener('message', handleMessage);
    }
  }, []);

  const param = new URLSearchParams({
    embed: "1",
    proto: "json",
    spin: "1",
    configure: "1",
    userId: "user-1",
    userName: "Benutzer 1",
    ui: "sketch",
    noSaveBtn: "1",
    noExitBtn: "1",
    saveAndExit: "0",
  });

  const drawioUrl = `${DRAWIO_URL}/?${param.toString()}`;

  return (
    <div id="app">
      <iframe ref={iframeRef} src={drawioUrl}>
      </iframe>
    </div>
  )
}

export default App