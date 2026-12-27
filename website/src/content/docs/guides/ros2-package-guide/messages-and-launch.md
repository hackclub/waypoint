---
title: Add Launch Files
description: Start all of your nodes with one command.
---

A **launch file** starts several nodes at once and gives each one its settings from `robot.yaml`. You need two:

- `bringup.launch.py` starts the robot
- `auton.launch.py` starts the robot and then drives your route

## Start the Robot

Create `launch/bringup.launch.py`:

```python title="launch/bringup.launch.py"
import os

from ament_index_python.packages import get_package_share_directory
from launch import LaunchDescription
from launch_ros.actions import Node

PACKAGE = 'cool_rover'


def generate_launch_description():
    settings = os.path.join(get_package_share_directory(PACKAGE), 'config', 'robot.yaml')

    return LaunchDescription([
        Node(package=PACKAGE, executable='motor_driver', name='motor_driver', parameters=[settings], output='screen'),
        # Add your open_loop_odom and imu_node here
    ])
```

`executable` is the name you gave the node in `setup.py`. `name` has to match its section in `robot.yaml`, or it won't get its settings. If you wrote a node for your own feature, add it here too.

### Say Where the IMU Is

Add one more entry to the list. This node comes with ROS 2 and tells other tools where the IMU sits on your robot:

```python title="launch/bringup.launch.py"
        Node(
            package='tf2_ros',
            executable='static_transform_publisher',
            name='base_to_imu_link',
            arguments=[
                '--x', '0.0', '--y', '0.0', '--z', '0.0',
                '--roll', '0.0', '--pitch', '0.0', '--yaw', '0.0',
                '--frame-id', 'base_link', '--child-frame-id', 'imu_link',
            ],
        ),
```

Fill in the numbers from your design:

- `x`, `y`, and `z` are how far the IMU is forward, left, and up from the center of your robot, in meters.
- `yaw` is how far the IMU is rotated, in radians. If the X arrow on the IMU board points toward the front of the robot, leave it at `0.0`. If it points left, use `1.5708`.

## Start the Autonomous Routine

Create `launch/auton.launch.py`. Copy the imports and the `PACKAGE` line from your first launch file, then add one more import that lets this one start it:

```python title="launch/auton.launch.py"
from launch.actions import IncludeLaunchDescription
```

```python title="launch/auton.launch.py"
def generate_launch_description():
    bringup = os.path.join(get_package_share_directory(PACKAGE), 'launch', 'bringup.launch.py')

    return LaunchDescription([
        IncludeLaunchDescription(bringup),
        # Add your simple_auton node here
    ])
```

Build your package one more time, and that's your code done!

You now have a PCB, a chassis, and a ROS 2 package. Time to [submit your robot](/guides/submission-requirements/)!
