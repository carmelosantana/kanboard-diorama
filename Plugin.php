<?php

namespace Kanboard\Plugin\Diorama;

use Kanboard\Core\Plugin\Base;

class Plugin extends Base
{
    public function initialize(): void
    {
    }

    public function getPluginName(): string
    {
        return 'Diorama';
    }

    public function getPluginDescription(): string
    {
        return 'A Bryce-style 3D scene toy for Kanboard: scene scripts in a sandbox, dice, populate and a tilt-shift look, exported to tasks.';
    }

    public function getPluginVersion(): string
    {
        return '0.1.0';
    }

    public function getPluginAuthor(): string
    {
        return 'Carmelo Santana';
    }

    public function getPluginHomepage(): string
    {
        return 'https://github.com/carmelosantana/kanboard-diorama';
    }

    public function getPluginLicense(): string
    {
        return 'MIT';
    }

    public function getCompatibleVersion(): string
    {
        return '>=1.2.47';
    }
}
