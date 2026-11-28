<?php

use Kanboard\Plugin\Diorama\Model\ChatPrompt;
use PHPUnit\Framework\TestCase;

class ChatPromptTest extends TestCase
{
    public function testUsesManifestAndKeepsOnlyTheLastSixTurns(): void
    {
        $history = [];
        for ($index = 1; $index <= 8; $index++) {
            $history[] = ['role' => $index % 2 ? 'user' : 'assistant', 'content' => "Turn $index"];
        }
        $params = [
            ['name' => 'mist', 'group' => 'sky', 'kind' => 'range', 'min' => 0, 'max' => 0.02, 'value' => 0.01],
            ['name' => 'mood', 'group' => 'sky', 'kind' => 'choice', 'options' => ['dawn', 'dusk'], 'value' => 'dusk'],
        ];
        $messages = ChatPrompt::build('sky({elevation: 6})', $params, 'Invalid sky', $history, 'Add fog');
        $this->assertSame('system', $messages[0]['role']);
        $manifest = json_decode(file_get_contents(__DIR__.'/../Assets/js/lib/api-manifest.json'), true);
        foreach ($manifest as $entry) {
            if ($entry['name'] !== 'model') {
                $this->assertStringContainsString($entry['signature'], $messages[0]['content']);
            }
        }
        $this->assertStringNotContainsString('model({', $messages[0]['content']);
        $this->assertStringContainsString('Model URLs are unsupported', $messages[0]['content']);
        $this->assertSame(array_slice($history, -6), array_slice($messages, 1, -1));
        $context = $messages[7]['content'];
        $this->assertStringContainsString('sky({elevation: 6})', $context);
        $this->assertStringContainsString(json_encode($params), $context);
        $this->assertStringContainsString('mist [sky] 0..0.02 = 0.01', $context);
        $this->assertStringContainsString('mood [sky] choice: dawn | dusk = dusk', $context);
        $this->assertStringContainsString('Invalid sky', $context);
        $this->assertStringContainsString('Request: Add fog', $context);
    }
}
