---
title: Learn the ROS 2 Basics
description: Run two example nodes and learn the few ROS 2 ideas this guide uses.
---

Make sure you've [installed ROS 2](/reference/set-up-ubuntu-for-ros/) first. Before writing your own nodes, run two that come with ROS 2 and watch them talk.

## Run Two Nodes

A **node** is a running program. Start one that sends messages:

```bash title="Ubuntu terminal 1"
ros2 run demo_nodes_cpp talker
```

Leave it running, open a second terminal, and start one that receives them:

```bash title="Ubuntu terminal 2"
ros2 run demo_nodes_py listener
```

The listener should print `I heard: [Hello World: ...]`.

## See How They Talk

Nodes talk by sending messages on a named **topic**. With both nodes still running, open a third terminal:

```bash title="Ubuntu terminal 3"
ros2 node list
ros2 topic list
ros2 topic echo /chatter
```

You should see both nodes, the `/chatter` topic they share, and then the messages themselves. A node that sends on a topic is a **publisher**. A node that receives from it is a **subscriber**.

Press `Ctrl+C` in each terminal to stop everything.

## Meet the Movement Message

Every topic has a **message type** that says what data it carries. Robots usually receive movement commands as a `Twist` message on a topic called `/cmd_vel`. See what's inside one:

```bash title="Ubuntu terminal"
ros2 interface show geometry_msgs/msg/Twist
```

## Read a Message Definition

You'll fill in a few different messages in this guide, and that command tells you what goes in each one. It prints something like this (some extra lines are left out):

```text title="Twist"
Vector3  linear
	float64 x
	float64 y
	float64 z
Vector3  angular
	float64 x
	float64 y
	float64 z
```

Each line is a type, then a name. The indented lines are **inside** the line above them. In Python, use a dot to go one level in:

```python title="Example"
msg = Twist()
msg.linear.x = 0.1
```

Here's what the types mean:

| Type | What to put there |
| --- | --- |
| `float64` | a decimal number, like `0.1` |
| `string` | text, like `'base_link'` |
| `PoseStamped[]` | a list of `PoseStamped` messages. Add to it with `.append()` |
| anything else, like `Vector3` | another message, so look at the lines indented below it |

To use a message, import it from its package. `geometry_msgs/msg/Twist` becomes `from geometry_msgs.msg import Twist`.

:::caution[Always use a decimal point]
Write `1.0`, not `1`, for a `float64`. A whole number crashes your node when it publishes, with a confusing `PyFloat_Check` or `core dumped` error.
:::

## How Your Robot Uses Twist

Your robot only uses two of the values in a `Twist`:

| Value | Meaning | Unit |
| --- | --- | --- |
| `linear.x` | drive forward (negative is backward) | meters per second |
| `angular.z` | turn left (negative is right) | radians per second |

That's enough ROS 2 to start building!

Next: [Create your package](/guides/ros2-package-guide/workspace/)
