<?php

namespace Kanboard\Plugin\Diorama\Controller;

use Kanboard\Controller\BaseController;

class StudioController extends BaseController
{
    public function show(): void
    {
        $nonce = bin2hex(random_bytes(16));
        $rules = $this->container['cspRules'];
        $rules['script-src'] = ($rules['script-src'] ?? $rules['default-src'] ?? "'self'")." 'nonce-$nonce'";
        $this->response
            ->withContentSecurityPolicy($rules)
            ->withHeader('Cache-Control', 'private, no-store')
            ->html($this->template->render('diorama:studio/frame', [
                'nonce' => $nonce,
                'frameUrl' => $this->helper->url->to('StudioController', 'frame', ['plugin' => 'Diorama'], bin2hex(random_bytes(16))),
                'assets' => $this->helper->url->dir().'plugins/Diorama/Assets/',
            ]));
    }

    public function frame(): void
    {
        $nonce = bin2hex(random_bytes(16));
        $this->response
            ->withContentSecurityPolicy([
                'default-src' => "'none'",
                'script-src' => "'nonce-$nonce' blob:",
                'img-src' => 'blob: data:',
                'connect-src' => "'none'",
                'style-src' => "'nonce-$nonce'",
                'sandbox' => 'allow-scripts',
                'frame-ancestors' => "'self'",
                'base-uri' => "'none'",
                'form-action' => "'none'",
            ])
            ->withSecurityHeaders()
            ->withHeader('X-Frame-Options', 'SAMEORIGIN')
            ->withHeader('Cache-Control', 'private, no-store')
            ->html($this->template->render('diorama:studio/frame', ['nonce' => $nonce]));
    }
}
