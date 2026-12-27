---
title: Write Your Autonomous Routine
description: Design a short route your robot can drive by itself.
---

Time for the fun part! This node drives your robot along a route **you** design by publishing the same `/cmd_vel` messages your motor node already understands.

## Design Your Route

A route is a list of steps. Each one says how long to drive, and how fast:

```python title="cool_rover/simple_auton.py"
# Each step is: (name, seconds, forward speed in m/s, turn speed in rad/s)
ROUTE = [
    ('wait', 2.0, 0.0, 0.0),
    ('drive forward', 2.0, 0.20, 0.0),
    ('pause', 0.5, 0.0, 0.0),
    ('turn left', 0.5, 0.0, 3.0),
]
```

Keep the decimal points, even for `0.0`. Create `simple_auton.py`, add it to `setup.py`, and write a route of your own. It could drive a square, do a little dance, or go deliver a snack!

Two bits of math help you plan it:

- **Distance** is speed × time. `0.20` m/s for `2.0` seconds is 0.4 meters.
- **Angle** is turn speed × time. A quarter turn is about 1.57 radians, so `3.0` rad/s for `0.5` seconds is close to 90 degrees.

Start with forward speeds around `0.20` and turn speeds around `3.0`. Much slower than that and the motors may not have enough power to move. You can fine-tune the numbers once your robot is driving.

## Drive the Route

`ROUTE` goes at the top of the file, under your imports. Below it, set up the node with a publisher, a timer, and a way to remember which step it's on:

```python title="cool_rover/simple_auton.py"
class SimpleAuton(Node):
    def __init__(self):
        super().__init__('simple_auton')
        self.publisher = self.create_publisher(Twist, 'cmd_vel', 10)
        self.step = 0
        self.step_start = self.get_clock().now()
        self.timer = self.create_timer(0.05, self.update)

    def drive(self, forward, turn):
        msg = Twist()
        msg.linear.x = forward
        msg.angular.z = turn
        self.publisher.publish(msg)
```

Then write `update(self)`. It runs 20 times per second, and each time it should:

1. Get the current step from `ROUTE`.
2. Work out how long that step has been running. You did the same thing with `dt` in your odometry node.
3. If there's time left, call `drive` with the step's speeds.
4. If time is up, move on to the next step and reset `step_start`.
5. After the last step, drive at zero, stop the timer with `self.timer.cancel()`, and log `Simple autonomous routine complete`.

:::caution[Don't use time.sleep()]
Sleeping freezes the whole node, so it can't send commands. Your motor node will think it's gone and stop.
:::

Add your `main` function and build your package. This node doesn't use any hardware, so you can try it on your computer with `ros2 run cool_rover simple_auton`. In a second terminal, run `ros2 topic echo /cmd_vel` to watch the commands change.

OrphBot's [`simple_auton.py`](https://github.com/SharKingStudios/orphbot-package/blob/main/orphbot/orphbot/simple_auton.py) is a good example if you get stuck.

## Go Further

This is where your robot gets its personality! If you added a servo, screen, or LEDs to your PCB, write a node for it. Your route could also use the IMU to turn more accurately, or react to a sensor.

Next: [Add launch files](/guides/ros2-package-guide/messages-and-launch/)
