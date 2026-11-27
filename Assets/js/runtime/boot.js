const channelNonce = location.hash.slice(1);

window.addEventListener('message', async function loadRuntime(event) {
    const message = acceptMessage(event, window.parent, channelNonce);
    if (window.parent === window || message?.type !== 'load-runtime') return;
    window.removeEventListener('message', loadRuntime);

    const reply = (type) => window.parent.postMessage({type, nonce: channelNonce}, event.origin);
    try {
        // Later addon and scene imports can reuse these URLs until the frame unloads.
        const urls = createModuleUrls(message.modules, source =>
            URL.createObjectURL(new Blob([source], {type: 'text/javascript'})),
        );
        const three = await import(urls.get('three'));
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
    }
});
