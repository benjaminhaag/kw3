import { useEffect, useRef, useState } from 'react'
import { Topbar } from './components/ui/layout/Topbar';
import { authEvents, keycloak } from './auth';
import { flushSync } from 'react-dom';

const FILE_API_URL = 'http://localhost:3001';
const DRAWIO_URL = 'http://localhost:8080';
const FILE_ID = 'poc-document-1';

function App() {

  const [authenticationLost, setAuthenticationLost] = useState(false);

  const iframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {

    const handleAuthenticationLost = () => {
      flushSync(() => {
        setAuthenticationLost(true);
      });
    }

    const handleTokenRefresh = () => {
      const accessToken = keycloak.token;
  
      if (!accessToken) {
        return;
      }

      iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({
          action: "updateAccessToken",
          accessToken,
        }),
        DRAWIO_URL
      );
    }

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

          const accessToken = keycloak.token;
          
          if (!accessToken) {
            throw new Error('Missing access token');
          }

          const res = await fetch(
            `${FILE_API_URL}/files/${FILE_ID}/content`,
            {
              headers: {
                Authorization: `Bearer ${accessToken}`,
              }
            }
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
            accessToken: keycloak.token,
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
    authEvents.addEventListener('tokenRefreshed', handleTokenRefresh);
    authEvents.addEventListener('authenticationLost', handleAuthenticationLost);

    return () => {
      window.removeEventListener('message', handleMessage);
      authEvents.removeEventListener('tokenRefreshed', handleTokenRefresh);
      authEvents.removeEventListener('authenticationLost', handleAuthenticationLost);
    }
  }, []);

  const param = new URLSearchParams({
    embed: "1",
    proto: "json",
    spin: "1",
    configure: "1",
    ui: "sketch",
    noSaveBtn: "1",
    noExitBtn: "1",
    saveAndExit: "0",
  });

  const drawioUrl = `${DRAWIO_URL}/?${param.toString()}`;

  if (authenticationLost) {
    return (
      <div className='flex h-dvh items-center justify-center'>
        <p>Redirecting to login...</p>
      </div>
    );  
  }

  return (
    <div className="flex d-dvh flex-col overflow-hidden h-full">
      <Topbar />

      <main className='min-h-0 flex-1'>
        <iframe className='block h-full w-full border-0' ref={iframeRef} src={drawioUrl}>
        </iframe>
      </main>
    </div>
  )
}

export default App