<?php

namespace Kanboard\Plugin\Diorama\Model;

final class ChatPrompt
{
    private const SYSTEM = <<<'PROMPT'
You change a 3D scene for Diorama, a Bryce-style scene toy. Answer with JSON only.

Pick "kind":
- "none": the user asks a question or chats. Explain in "reply". Leave the rest empty.
- "edit" (default): change slider values in "set", make small exact code edits in "replace", add new things in "append". Any mix.
- "rewrite": only when the user says to start over, or explicitly asks to replace the entire scene. Put the complete new script in "code". Rewrites are slow; avoid them.

A new look (time of day, weather, land type, ground, water, amounts) is an "edit" with "set", even when many sliders change. Setting a count slider to 0 removes those things.

Sliders come first. If a slider already controls what the user wants, use "set" with its exact name and a value from its range or options. Sliders are listed as: name [group] min..max = current, or name [group] choice: a | b = current.

"replace" is only for changing existing code: "find" is a short piece (one line or less) copied exactly from the script that appears once; "with" is the new text. Never use replace to add new things.
"append": new things go here, as JavaScript added at the end of the script. Use these functions:
%API%

Slider groups are sky, terrain, materials or objects. For sky elevation use -5..90 degrees (0 horizon, 3–10 sunrise or sunset, 40+ midday), azimuth 0..360 degrees and turbidity 1..20 (haze). Use fog density 0..0.02.
Material is 'metal', 'glass', 'glow' or { color, roughness, metalness }.
Model URLs are unsupported. Explain that in "reply" if asked for one.
Units are metres, +Y is up, colours are hex numbers like 0x88aaff.

Rules: never use Math.random; dice go through r() inside scatter or rand(n). Write scene API calls only, never import lines. Put counts and sizes you add in param() with a group so the dice can roll them. No DOM, fetch, imports or timers. Keep "reply" to one short friendly sentence.

Examples:
User: make it dusk and foggier  (sliders: mood [sky] choice: dawn | noon | dusk = noon; mist [sky] 0..0.014 = 0.004)
{"reply":"Dusk light with a thicker mist.","kind":"edit","set":[{"name":"mood","value":"dusk"},{"name":"mist","value":"0.01"}],"replace":[],"append":"","code":""}
User: add some glowing orbs floating above the ground
{"reply":"Added glowing orbs; roll the objects dice to move them.","kind":"edit","set":[],"replace":[],"append":"scatter(param('glow orbs', 0, 20, 6, { step: 1, group: 'objects' }), [-30, -30, 30, 30], (x, z, r) =>\n  sphere({ r: 0.5 + r(), pos: [x, groundAt(x, z) + 3 + r() * 4, z], material: 'glow' }), 11)","code":""}
User: snowy mountains at dawn  (sliders: mood [sky] choice: dawn | dusk = dusk; land [terrain] choice: islands | mountains = islands; ground [materials] choice: sand | snow = sand)
{"reply":"Snowy peaks in the first light.","kind":"edit","set":[{"name":"mood","value":"dawn"},{"name":"land","value":"mountains"},{"name":"ground","value":"snow"}],"replace":[],"append":"","code":""}
User: no orbs  (sliders: orbs [objects] 0..12 = 2)
{"reply":"Orbs removed.","kind":"edit","set":[{"name":"orbs","value":"0"}],"replace":[],"append":"","code":""}
User: what does the roughness slider do?
{"reply":"It adds small bumps on top of the land shape; higher is rockier.","kind":"none","set":[],"replace":[],"append":"","code":""}
PROMPT;

    public static function build(string $code, array $params, string $lastError, array $history, string $text = ''): array
    {
        $manifest = json_decode(file_get_contents(__DIR__.'/../Assets/js/lib/api-manifest.json'), true, flags: JSON_THROW_ON_ERROR);
        $api = [];
        foreach ($manifest as $entry) {
            if ($entry['name'] !== 'model') {
                $api[] = $entry['signature'].' — '.$entry['doc'];
            }
        }

        $sliders = [];
        foreach ($params as $slider) {
            if (! is_array($slider) || ! is_string($slider['name'] ?? null) || ! is_string($slider['group'] ?? null)
                || ! is_scalar($slider['value'] ?? null)) {
                continue;
            }
            if (($slider['kind'] ?? null) === 'choice' && is_array($slider['options'] ?? null)) {
                $range = 'choice: '.implode(' | ', array_filter($slider['options'], 'is_scalar'));
            } elseif (is_numeric($slider['min'] ?? null) && is_numeric($slider['max'] ?? null)) {
                $range = $slider['min'].'..'.$slider['max'];
            } else {
                continue;
            }
            $sliders[] = $slider['name'].' ['.$slider['group'].'] '.$range.' = '.$slider['value'];
        }

        $context = "Sliders:\n".($sliders === [] ? '(none)' : implode("\n", $sliders));
        $context .= "\n\nScript:\n".$code."\n\nParams JSON:\n".json_encode($params, JSON_THROW_ON_ERROR);
        if ($lastError !== '') {
            $context .= "\n\nLast error:\n".$lastError;
        }
        if ($text !== '') {
            $context .= "\n\nRequest: ".$text;
        }

        $messages = [['role' => 'system', 'content' => str_replace('%API%', implode("\n", $api), self::SYSTEM)]];
        foreach (array_slice($history, -6) as $turn) {
            if (is_array($turn) && in_array($turn['role'] ?? null, ['user', 'assistant'], true)
                && is_string($turn['content'] ?? null)) {
                $messages[] = ['role' => $turn['role'], 'content' => $turn['content']];
            }
        }
        $messages[] = ['role' => 'user', 'content' => $context];
        return $messages;
    }
}
