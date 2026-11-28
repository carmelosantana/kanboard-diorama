<?php

use Kanboard\Core\Http\Request;
use Kanboard\Core\Http\Response;
use Kanboard\Plugin\Diorama\Controller\StudioController;
use KanboardTests\units\Base;

class StudioFrameTest extends Base
{
    public function testFrameResponseHasRestrictedPolicyAndNoncedBootScript(): void
    {
        [$headers, $body] = $this->requestStudio('frame');

        $this->assertSame('SAMEORIGIN', $headers['X-Frame-Options']);
        $directives = [];
        foreach (explode(';', trim($headers['Content-Security-Policy'], "; \t")) as $directive) {
            [$name, $value] = explode(' ', trim($directive), 2);
            $directives[$name] = $value;
        }
        $this->assertSame("'none'", $directives['default-src']);
        $this->assertSame("'none'", $directives['connect-src']);
        // Chromium logs an error for the unshipped webrtc directive; boot.js removes the WebRTC globals instead.
        $this->assertArrayNotHasKey('webrtc', $directives);
        $this->assertSame('blob: data:', $directives['img-src']);
        $this->assertMatchesRegularExpression("/^'nonce-[a-f0-9]{32}' blob:$/D", $directives['script-src']);
        [$scriptNonce] = explode(' ', $directives['script-src']);
        $this->assertSame($scriptNonce, $directives['style-src']);
        $nonce = substr($scriptNonce, 7, -1);
        $this->assertMatchesRegularExpression('/<script\b[^>]*\bnonce="'.preg_quote($nonce, '/').'"/', $body);
    }

    public function testStudioUsesAnOpaqueSandbox(): void
    {
        [, $body] = $this->requestStudio('show');

        $page = \Dom\HTMLDocument::createFromString($body);
        $frames = $page->getElementsByTagName('iframe');
        $this->assertCount(1, $frames);
        $frame = $frames->item(0);
        $this->assertSame('allow-scripts', $frame->getAttribute('sandbox'));
        parse_str(parse_url($frame->getAttribute('src'), PHP_URL_QUERY), $query);
        $this->assertSame('StudioController', $query['controller'] ?? null);
        $this->assertSame('frame', $query['action'] ?? null);
        $this->assertSame('Diorama', $query['plugin'] ?? null);
    }

    private function requestStudio(string $action): array
    {
        $this->container['request'] = new Request(
            $this->container,
            ['REQUEST_METHOD' => 'GET', 'PHP_SELF' => '/index.php'],
            ['controller' => 'StudioController', 'action' => $action, 'plugin' => 'Diorama']
        );
        $response = $this->getMockBuilder(Response::class)
            ->setConstructorArgs([$this->container])
            ->onlyMethods(['send'])
            ->getMock();
        $response->expects($this->once())->method('send');
        $response->withContentSecurityPolicy(['script-src' => "'self'"])->withXframe();
        $this->container['response'] = $response;

        (new StudioController($this->container))->$action();

        $this->assertSame(200, (new ReflectionProperty(Response::class, 'httpStatusCode'))->getValue($response));
        return array_map(
            static fn ($name) => (new ReflectionProperty(Response::class, $name))->getValue($response),
            ['httpHeaders', 'httpBody']
        );
    }
}
