<?php

use Kanboard\Core\Security\Role;
use KanboardTests\units\Base;

class ControllerAuthorizationTest extends Base
{
    public function testProjectMembersAreNotBlockedByCoreControllerAclCollisions(): void
    {
        foreach (glob(__DIR__.'/../Controller/*Controller.php') as $file) {
            $controller = basename($file, '.php');
            $class = 'Kanboard\\Plugin\\Diorama\\Controller\\'.$controller;
            $reflection = new ReflectionClass($class);

            foreach ($reflection->getMethods(ReflectionMethod::IS_PUBLIC) as $method) {
                if ($method->isConstructor() || $method->getDeclaringClass()->getName() !== $class) {
                    continue;
                }
                $this->assertTrue(
                    $this->container['projectAuthorization']->isAllowed(
                        $controller,
                        $method->getName(),
                        Role::PROJECT_MEMBER
                    ),
                    $controller.'::'.$method->getName().' collides with a core project ACL entry'
                );
            }
        }
    }
}
