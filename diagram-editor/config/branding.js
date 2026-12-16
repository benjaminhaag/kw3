(function()
{
    const product = 'kw3 Diagram Editor';
    const sourceNotice = product + ' is based on the draw.io source code and is independently ' +
        'maintained by the kw3 project. It is not affiliated with or endorsed by the upstream ' +
        'project or its trademark owners.';
    let suffix = '-light';

    function asset(extension)
    {
        return 'branding/kw3-diagram-editor' + suffix + '.' + extension;
    }

    function logo(image)
    {
        image.setAttribute('data-kw3-logo', '');
        image.src = asset('svg');
    }

    function applyTheme(dark)
    {
        suffix = dark ? '' : '-light';
        document.documentElement.style.setProperty('--kw3-diagram-logo', 'url("' +
            new URL(asset('svg'), document.baseURI).href + '")');

        for (const icon of document.querySelectorAll('link[data-kw3-icon]'))
        {
            icon.href = asset(icon.type === 'image/svg+xml' ? 'svg' : 'ico');
        }

        for (const image of document.querySelectorAll('img[data-kw3-logo]'))
        {
            logo(image);
        }
    }

    // The existing bootstrap parses URL parameters before this script runs.
    // The editor's darkModeChanged event takes over once settings have loaded.
    let theme = urlParams.dark ?? undefined;

    if (theme === undefined && urlParams.embed !== '1' && isLocalStorage)
    {
        try
        {
            const key = urlParams.ui === 'sketch' ? '.sketch-config' : '.drawio-config';
            theme = JSON.parse(localStorage.getItem(key))?.darkMode ?? undefined;
        }
        catch
        {
            // Until the editor initializes, use the normal standalone default.
        }
    }

    const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    applyTheme(theme === '1' || theme === true || (theme !== '0' && theme !== false &&
        (urlParams.ui === 'dark' || ((theme === 'auto' || theme === undefined) &&
            urlParams.embed !== '1' && systemDark))));
    window.KW3DiagramBranding = { product, sourceNotice, logo, applyTheme };
})();
