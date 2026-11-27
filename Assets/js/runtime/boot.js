const channelNonce = location.hash.slice(1);

window.addEventListener('message', async function loadRuntime(event) {
    const message = acceptMessage(event, window.parent, channelNonce);
    if (window.parent === window || message?.type !== 'load-runtime') return;
    window.removeEventListener('message', loadRuntime);

    const reply = (type) => window.parent.postMessage({type, nonce: channelNonce}, event.origin);
    const urls = [];
    try {
        const imports = Object.create(null);
        for (const [specifier, text] of Object.entries(message.modules)) {
            // Blob URLs have no directory for the pinned Three entry's relative import and re-export.
            const source = specifier === 'three' ? text.replaceAll("'./three.core.js'", "'three-core'") : text;
            const url = URL.createObjectURL(new Blob([source], {type: 'text/javascript'}));
            urls.push(url);
            imports[specifier] = url;
        }
        const map = document.createElement('script');
        map.type = 'importmap';
        map.nonce = document.getElementById('diorama-boot').nonce;
        map.textContent = JSON.stringify({imports});
        document.head.append(map);

        const three = await import('three');
        const renderer = new three.WebGLRenderer({antialias: true});
        const scene = new three.Scene();
        const camera = new three.PerspectiveCamera(50, 2, 0.1, 10);
        camera.position.z = 3;
        const box = new three.Mesh(new three.BoxGeometry(), new three.MeshNormalMaterial());
        box.rotation.set(0.4, 0.6, 0);
        scene.add(box);
        renderer.setSize(300, 150, false);
        document.body.append(renderer.domElement);
        renderer.render(scene, camera);
        reply('ready');
    } catch (error) {
        console.error(error);
        reply('error');
    } finally {
        for (const url of urls) URL.revokeObjectURL(url);
    }
});
