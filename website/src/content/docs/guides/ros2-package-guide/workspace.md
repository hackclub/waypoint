---
title: Create Your Package
description: Set up your ROS 2 package and run your first node.
---

A **package** is a folder of ROS 2 code. It lives inside a **workspace**, which is the folder you build from.

## Pick a Name

Name your package after your robot, using only lowercase letters, numbers, and underscores. This guide uses `cool_rover`. **Everywhere you see `cool_rover`, use your own name instead.**

## Create the Package

```bash title="Ubuntu terminal"
mkdir -p ~/cool_rover_ws/src
cd ~/cool_rover_ws/src
ros2 pkg create cool_rover --build-type ament_python --license MIT \
  --dependencies rclpy geometry_msgs sensor_msgs nav_msgs tf2_ros ament_index_python launch launch_ros
mkdir cool_rover/config cool_rover/launch
```

Open `~/cool_rover_ws` in VS Code. On Windows, install the [WSL extension](https://marketplace.visualstudio.com/items?itemName=ms-vscode-remote.remote-wsl), then run `code ~/cool_rover_ws` from your Ubuntu terminal. Install the Python extension too, since it underlines typos as you write.

These are the parts you'll use:

```text title="Package layout"
cool_rover_ws/
  src/
    cool_rover/
      cool_rover/    your nodes go here
      config/        your settings file goes here
      launch/        your launch files go here
      package.xml    info about your package
      setup.py       tells ROS 2 what to install
```

Yes, there is a `cool_rover` folder inside `cool_rover`. That's normal!

## Write Your First Node

Create `hello_node.py` in the inner `cool_rover` folder, next to `__init__.py`:

```python title="cool_rover/hello_node.py"
import rclpy
from rclpy.executors import ExternalShutdownException
from rclpy.node import Node


class HelloNode(Node):
    def __init__(self):
        super().__init__('hello_node')
        self.create_timer(1.0, self.say_hello)

    def say_hello(self):
        self.get_logger().info('Hello from my robot!')


def main():
    rclpy.init()
    node = HelloNode()
    try:
        rclpy.spin(node)
    except (KeyboardInterrupt, ExternalShutdownException):
        pass
```

Every node you write will have this shape. `__init__` sets things up, the timer calls a function again and again, and `rclpy.spin` keeps the node running until you press `Ctrl+C`. The `node = HelloNode()` line in `main` is where you put the name of your own class.

## Tell ROS 2 About It

Open `setup.py`. Add these two imports at the top:

```python title="setup.py"
from glob import glob
import os
```

Replace `data_files` with this, so your settings and launch files get installed too:

```python title="setup.py"
    data_files=[
        ('share/ament_index/resource_index/packages', ['resource/' + package_name]),
        ('share/' + package_name, ['package.xml']),
        (os.path.join('share', package_name, 'config'), glob('config/*.yaml')),
        (os.path.join('share', package_name, 'launch'), glob('launch/*.launch.py')),
    ],
```

Then replace `entry_points`. Each line inside `console_scripts` gives one node a name you can run:

```python title="setup.py"
    entry_points={
        'console_scripts': [
            'hello = cool_rover.hello_node:main',
        ],
    },
```

## Build and Run

```bash title="Ubuntu terminal"
cd ~/cool_rover_ws
colcon build --symlink-install
source install/setup.bash
ros2 run cool_rover hello
```

You should see `Hello from my robot!` once per second. Press `Ctrl+C` to stop it.

:::tip[Tip]
Run the first three commands whenever you add a file or change `setup.py`. Run `source install/setup.bash` from `~/cool_rover_ws` in every new terminal, or ROS 2 won't find your package.
:::

If you get `No executable found`, check your `console_scripts` line for typos and build again.

Next: [Write the movement nodes](/guides/ros2-package-guide/driving/)
