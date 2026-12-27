---
title: Write the Movement Nodes
description: Write the nodes that drive the motors and estimate the robot's position.
---

You'll write two nodes on this page. Both listen to `/cmd_vel`: one drives the motors, and the other estimates where the robot went.

## Add Your Settings

Settings that depend on your robot go in one file, so you can change them later without touching your code. Create `config/robot.yaml`:

```yaml title="config/robot.yaml"
motor_driver:
  ros__parameters:
    left_front_pins: [6, 13]
    left_rear_pins: [19, 26]
    right_front_pins: [12, 16]
    right_rear_pins: [20, 21]
    invert_left: false
    invert_right: false
    wheel_separation_m: 0.13
    max_wheel_speed_mps: 0.40
    max_output: 0.60
    command_timeout_s: 0.50

open_loop_odom:
  ros__parameters:
    linear_scale: 1.0
    angular_scale: 1.0
    command_timeout_s: 0.50
```

Change these to match your robot:

- **Pins:** these are OrphBot's, so replace them with the GPIO numbers from your schematic. Each motor uses one pair of labels, like `D1_IN1` and `D1_IN2`. You choose which pair runs which wheel.
- **`wheel_separation_m`:** the distance between your left and right wheels, in meters.

The other values are good starting points.

:::caution[Use GPIO numbers]
Use the GPIO number, not the physical pin number. GPIO6 is `6`, even though it is physical pin 31 on the header.
:::

## Write the Motor Node

Create `motor_driver.py` next to `hello_node.py`, and add it to `console_scripts` in `setup.py` the same way you added `hello`.

### Control One Motor

Each motor has two driver pins. Power on the first pin drives it forward, and power on the second drives it backward. PWM switches the pin on and off quickly to control the speed.

```python title="cool_rover/motor_driver.py"
class Motor:
    """One motor, controlled by two motor driver pins."""

    def __init__(self, pins, pin_factory):
        from gpiozero import PWMOutputDevice

        forward_pin, reverse_pin = pins
        self.forward = PWMOutputDevice(forward_pin, pin_factory=pin_factory)
        self.reverse = PWMOutputDevice(reverse_pin, pin_factory=pin_factory)

    def set_power(self, power):
        """Set power from -1.0 (full reverse) to 1.0 (full forward)."""
        self.forward.value = max(power, 0.0)
        self.reverse.value = max(-power, 0.0)
```

`gpiozero` controls the Raspberry Pi's pins, so this node gives an error if you run it on your computer.

### Set Up the Node

Below `Motor`, start the node. At the top of the file, import `time`, `Twist` from `geometry_msgs.msg`, and the same `rclpy` pieces as your hello node.

```python title="cool_rover/motor_driver.py"
class MotorDriver(Node):
    def __init__(self):
        super().__init__(
            'motor_driver',
            automatically_declare_parameters_from_overrides=True,
        )
        self.wheel_separation = self.setting('wheel_separation_m')
        self.timeout = self.setting('command_timeout_s')
        # Load your other settings here the same way

        from gpiozero.pins.lgpio import LGPIOFactory
        pin_factory = LGPIOFactory()
        self.left_motors = [
            Motor(self.setting('left_front_pins'), pin_factory),
            Motor(self.setting('left_rear_pins'), pin_factory),
        ]
        # Create self.right_motors here

        self.last_command_time = 0.0
        self.create_subscription(Twist, 'cmd_vel', self.on_command, 10)
        self.create_timer(0.05, self.check_timeout)

    def setting(self, name):
        return self.get_parameter(name).value
```

The long option in `super().__init__` loads everything under `motor_driver` in `robot.yaml`. `create_subscription` calls `on_command` every time a message arrives on `cmd_vel`, and the `10` is how many messages can wait in line.

Everything from here to `main` goes inside this class, so keep it indented to match `setting`.

### Turn Commands Into Power

Now write `on_command(self, msg)`, which runs each time a `Twist` arrives. To turn, one side has to drive faster than the other:

```text
left speed  = linear.x - angular.z * wheel_separation / 2
right speed = linear.x + angular.z * wheel_separation / 2
```

Your function needs to:

1. Work out the speed for each side.
2. Divide each speed by `max_wheel_speed_mps` to get a power.
3. Keep the power between `-max_output` and `max_output`. Python's `min()` and `max()` are handy for this.
4. Flip the sign of a side if its `invert` setting is true.
5. Call `set_power` on every motor.
6. Save the current time with `self.last_command_time = time.monotonic()`.

:::tip[Tip]
Put steps 4 and 5 in their own function, like `set_motors(self, left, right)`. You'll use it again in a second.
:::

### Stop When Commands Stop

If your Wi-Fi drops, the robot shouldn't keep driving into a wall. This function stops it when commands go quiet.:

```python title="cool_rover/motor_driver.py"
    def check_timeout(self):
        if time.monotonic() - self.last_command_time > self.timeout:
            self.set_motors(0.0, 0.0)
```

Finish the file with a `main` function like the one in your hello node. Add a `finally:` block that sets the motors to zero, so they also stop when you press `Ctrl+C`.

## Write the Odometry Node

**Odometry** is the robot's estimate of its own position. Your kit doesn't have wheel encoders, so this node assumes the robot did exactly what it was told. It will drift over time, and that's okay.

Create `open_loop_odom.py` and add it to `setup.py`. Set it up like the motor node, with these in `__init__`:

```python title="cool_rover/open_loop_odom.py"
        # Where the robot is, and how fast it was told to move
        self.x = 0.0
        self.y = 0.0
        self.yaw = 0.0
        self.speed = 0.0
        self.turn_speed = 0.0

        self.last_update = self.get_clock().now()
        self.last_command = self.get_clock().now()
        self.path = Path()

        self.odom_pub = self.create_publisher(Odometry, 'odom', 10)
        self.path_pub = self.create_publisher(Path, 'path', 10)
        self.tf_broadcaster = TransformBroadcaster(self)
        self.create_subscription(Twist, 'cmd_vel', self.on_command, 10)
        self.create_timer(0.1, self.update)
```

Load your three `open_loop_odom` settings in `__init__` too. You'll need these new imports:

```python title="cool_rover/open_loop_odom.py"
import math

from geometry_msgs.msg import PoseStamped, TransformStamped, Twist
from nav_msgs.msg import Odometry, Path
from tf2_ros import TransformBroadcaster
```

Your `on_command` only needs to save the speed, the turn speed, and the time. Multiply the speeds by `linear_scale` and `angular_scale` so you can correct them later.

### Update the Position

Start `update` by finding out how much time has passed:

```python title="cool_rover/open_loop_odom.py"
    def update(self):
        now = self.get_clock().now()
        dt = (now - self.last_update).nanoseconds / 1e9
        self.last_update = now
```

Next, set both speeds to zero if the last command is older than `command_timeout_s`, since the motors will have stopped too. You can find its age the same way you found `dt`. Then move the robot, using distance = speed × time:

```text
yaw = yaw + turn_speed * dt
x   = x + speed * cos(yaw) * dt
y   = y + speed * sin(yaw) * dt
```

`math.cos` and `math.sin` split the movement into x and y based on which way the robot is facing.

### Publish It

Publish an `Odometry` message at the end of `update`:

```python title="cool_rover/open_loop_odom.py"
        odom = Odometry()
        odom.header.stamp = now.to_msg()
        odom.header.frame_id = 'odom'
        odom.child_frame_id = 'base_link'
        odom.pose.pose.position.x = self.x
        odom.pose.pose.position.y = self.y
        # ROS 2 stores rotation as a quaternion. For a flat robot, this is all you need.
        odom.pose.pose.orientation.z = math.sin(self.yaw / 2.0)
        odom.pose.pose.orientation.w = math.cos(self.yaw / 2.0)
        odom.twist.twist.linear.x = self.speed
        odom.twist.twist.angular.z = self.turn_speed
        self.odom_pub.publish(odom)
```

`odom` is where the robot started, and `base_link` is the robot itself.

RViz, the ROS 2 visualizer, needs the same position in two more forms. Add these yourself:

- **A transform** says where one thing is compared to another. Create a `TransformStamped()`, fill it in, and send it with `self.tf_broadcaster.sendTransform(transform)`.
- **A path** is a list of past positions. Each time, create a `PoseStamped()`, fill it in, and append it to `self.path.poses`. Then set `self.path.header` and publish `self.path`. Keep only the last 500 poses so the list doesn't grow forever.

Use what you learned about [reading a message definition](/guides/ros2-package-guide/fundamentals/#read-a-message-definition) to see what goes in them:

```bash title="Ubuntu terminal"
ros2 interface show geometry_msgs/msg/TransformStamped
ros2 interface show geometry_msgs/msg/PoseStamped
```

You already have every value you need. For example, both messages have a `header`, and you can reuse `odom.header`. If you get stuck, the [message types page](/reference/ros2-message-types/) shows both of them filled in.

## Build It

```bash title="Ubuntu terminal"
cd ~/cool_rover_ws
colcon build --symlink-install
source install/setup.bash
```

Stuck? Compare with `motor_driver.py` and `odom_publisher.py` in [OrphBot's package](https://github.com/SharKingStudios/orphbot-package/tree/main/orphbot/orphbot).

Next: [Write the IMU node](/guides/ros2-package-guide/imu/)
