<?php

use KanboardTests\units\Base;

/**
 * Assets/vendor/VENDOR.md lists every vendored file as a table row:
 * | `path/relative/to/Assets/vendor` | <sha256> |
 */
class VendorTest extends Base
{
    private const VENDOR = __DIR__.'/../Assets/vendor';

    /** @return array<string, string> path => sha256 */
    private function listed(): array
    {
        $this->assertFileExists(self::VENDOR.'/VENDOR.md');
        preg_match_all('/^\|\s*`([^`]+)`\s*\|\s*([0-9a-f]{64})\s*\|/m', file_get_contents(self::VENDOR.'/VENDOR.md'), $m, PREG_SET_ORDER);
        $files = [];
        foreach ($m as [, $path, $hash]) {
            $this->assertArrayNotHasKey($path, $files, "$path listed twice");
            $files[$path] = $hash;
        }
        $this->assertNotEmpty($files, 'VENDOR.md lists no files');
        return $files;
    }

    public function testListedFilesExistWithMatchingHashes(): void
    {
        foreach ($this->listed() as $path => $hash) {
            $file = self::VENDOR.'/'.$path;
            $this->assertFileExists($file);
            $this->assertSame($hash, hash_file('sha256', $file), "$path hash drifted");
        }
    }

    public function testNoUnlistedFiles(): void
    {
        $listed = $this->listed();
        $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator(self::VENDOR, FilesystemIterator::SKIP_DOTS));
        foreach ($it as $file) {
            $rel = substr($file->getPathname(), strlen(self::VENDOR) + 1);
            if ($rel === 'VENDOR.md') {
                continue;
            }
            $this->assertArrayHasKey($rel, $listed, "$rel is vendored but not listed in VENDOR.md");
        }
    }

    public function testThreeModuleAndCoreArePinnedTogether(): void
    {
        $paths = array_keys($this->listed());
        $module = preg_grep('#^three@[\d.]+/build/three\.module\.js$#', $paths);
        $this->assertCount(1, $module);
        $dir = dirname(reset($module));
        $this->assertContains("$dir/three.core.js", $paths, 'three.module.js imports ./three.core.js');
    }
}
