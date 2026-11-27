<?php

use Kanboard\Plugin\Diorama\Plugin;
use KanboardTests\units\Base;

class PluginVersionTest extends Base
{
    private function manifest(): object
    {
        return json_decode(file_get_contents(__DIR__.'/../plugin.json'), false, 512, JSON_THROW_ON_ERROR);
    }

    /** @return array<string, string> plugin => min_version */
    private function deps(object $manifest, string $key): array
    {
        $this->assertIsArray($manifest->{$key} ?? null, "$key must be an array of objects");
        $versions = [];
        foreach ($manifest->{$key} as $dep) {
            $this->assertIsObject($dep);
            $this->assertMatchesRegularExpression('/^\d+\.\d+\.\d+$/D', $dep->min_version);
            $this->assertIsString($dep->reason);
            $this->assertNotSame('', trim($dep->reason));
            $this->assertArrayNotHasKey($dep->plugin, $versions);
            $versions[$dep->plugin] = $dep->min_version;
        }
        return $versions;
    }

    public function testVersionMatchesManifest(): void
    {
        $plugin = new Plugin($this->container);
        $this->assertSame('0.1.0', $plugin->getPluginVersion());
        $this->assertSame($plugin->getPluginVersion(), $this->manifest()->version);
        $this->assertSame('Diorama', $plugin->getPluginName());
    }

    public function testRequiresHarborOnly(): void
    {
        $requires = $this->deps($this->manifest(), 'requires');
        $this->assertSame('2.0.0', $requires['Harbor'] ?? null);
        $this->assertArrayNotHasKey('AiConnector', $requires);
    }

    public function testRecommendsExactlyAiConnector(): void
    {
        $this->assertSame(['AiConnector' => '1.3.0'], $this->deps($this->manifest(), 'recommends'));
    }
}
