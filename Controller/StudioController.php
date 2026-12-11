<?php

namespace Kanboard\Plugin\Diorama\Controller;

use Kanboard\Controller\BaseController;
use Kanboard\Core\Controller\AccessForbiddenException;
use Kanboard\Core\Controller\PageNotFoundException;
use Kanboard\Core\Security\Role;
use Kanboard\Plugin\AiConnector\Model\AiQuota;
use Kanboard\Plugin\AiConnector\Model\ProviderRegistry;

class StudioController extends BaseController
{
    public function show(): void
    {
        if ($this->request->getMethod() !== 'GET') {
            $this->response->withHeader('Allow', 'GET')->status(405);
            return;
        }

        $scene = $this->request->getStringParam('scene_id', null) === null
            ? null
            : $this->getStudioScene($this->request->getIntegerParam('scene_id'));
        $saveUrl = null;
        if ($scene !== null && ($this->userSession->isAdmin()
            || $this->helper->projectRole->getProjectUserRole((int) $scene['project_id']) !== Role::PROJECT_VIEWER)) {
            $saveUrl = $this->helper->url->to('SceneController', 'save', ['plugin' => 'Diorama', 'scene_id' => $scene['id']]);
        }
        // The Studio is a page of its own, outside Harbor's layout, so it carries the person's theme itself.
        $theme = $this->userSession->getTheme();
        $preset = preg_replace('/[^a-z0-9-]/', '', (string) $this->configModel->get('harbor_preset', 'newburgh')) ?: 'newburgh';
        $nonce = bin2hex(random_bytes(16));
        $rules = $this->container['cspRules'];
        $rules['script-src'] = ($rules['script-src'] ?? $rules['default-src'] ?? "'self'")." 'nonce-$nonce'";
        $this->response
            ->withContentSecurityPolicy($rules)
            ->withHeader('Cache-Control', 'private, no-store')
            ->html($this->template->render('diorama:studio/show', [
                'nonce' => $nonce,
                'frameUrl' => $this->helper->url->to('StudioController', 'frame', ['plugin' => 'Diorama'], bin2hex(random_bytes(16))),
                'assets' => $this->helper->url->dir().'plugins/Diorama/Assets/',
                'harborCss' => $this->helper->url->dir().'plugins/Harbor/Assets/css/tokens.css',
                'language' => $this->userSession->getLanguage() ?: 'en',
                'themeClasses' => ($theme === 'light' ? 'theme-light' : 'theme-dark').' preset-'.$preset,
                'colorScheme' => $theme === 'auto' ? 'light dark' : ($theme === 'light' ? 'light' : 'dark'),
                'themeAutoJs' => $theme === 'auto' ? $this->helper->url->dir().'plugins/Harbor/Assets/js/theme-auto.js' : null,
                'scene' => $scene,
                'saveUrl' => $saveUrl,
                'csrf' => $this->token->getReusableCSRFToken(),
                'showChat' => class_exists(ProviderRegistry::class) && class_exists(AiQuota::class)
                    && method_exists(AiQuota::class, 'reserve') && (new ProviderRegistry($this->container))->isReady(),
            ]));
    }

    private function getStudioScene(int $sceneId): array
    {
        $scene = $this->dioramaSceneModel->getById($sceneId);
        if ($scene === null) {
            throw new PageNotFoundException();
        }

        $projectId = (int) $scene['project_id'];
        $userId = (int) $this->userSession->getId();
        if (! $this->userModel->isActive($userId)
            || ! $this->projectModel->exists($projectId)
            || (! $this->userSession->isAdmin() && $this->helper->projectRole->getProjectUserRole($projectId) === '')) {
            throw new AccessForbiddenException();
        }

        foreach (['params', 'locks', 'camera', 'packs'] as $field) {
            $scene[$field] = json_decode($scene[$field]);
        }
        return $scene;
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
