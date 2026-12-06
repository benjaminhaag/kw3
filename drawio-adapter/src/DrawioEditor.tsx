import { useEffect, useRef } from 'react';
import type { EditorTheme } from './protocol';

const FILE_API_URL = 'http://localhost:3001';
const DRAWIO_URL = 'http://localhost:8080';

interface DrawioEditorProps {
    id: string;
    accessToken: string;
    theme: EditorTheme;
}

export function DrawioEditor({
    id,
    accessToken,
    theme,
}: DrawioEditorProps) {

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const accessTokenRef = useRef(accessToken);
  const themeRef = useRef(theme);

  useEffect(() => {
      accessTokenRef.current = accessToken;

      iframeRef.current?.contentWindow?.postMessage(
          JSON.stringify({
              action: 'updateAccessToken',
              accessToken,
          }),
          DRAWIO_URL
      );
  }, [accessToken]);

  useEffect(() => {
    themeRef.current = theme;

    iframeRef.current?.contentWindow?.postMessage(
        JSON.stringify({
            action: 'updateTheme',
            theme,
        }),
        DRAWIO_URL
    );
  }, [theme]);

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

          const accessToken = accessTokenRef.current;
          
          if (!accessToken) {
            throw new Error('Missing access token');
          }

          const res = await fetch(
            `${FILE_API_URL}/files/${id}/content`,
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
            accessToken: accessTokenRef.current,
            dark: themeRef.current === 'dark',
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
  }, [id]);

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

  return (
    <iframe className='block h-full w-full border-0' ref={iframeRef} src={drawioUrl}>
    </iframe>
  )
}