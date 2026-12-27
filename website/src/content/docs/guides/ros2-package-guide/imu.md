---
title: Write the IMU Node
description: Write the node that reads the MPU6050 on your PCB.
---

The MPU6050 on your PCB is an **IMU**. It measures acceleration and how fast the robot is turning. This node reads it 20 times per second and publishes the result on `/imu/data_raw`.

## Add Its Settings

Add this to the bottom of `config/robot.yaml`:

```yaml title="config/robot.yaml"
imu_node:
  ros__parameters:
    bus: 1
    address: 0x68
```

These match the PCB guide. If you connected the IMU's `AD0` pin to 3.3V, use `0x69` instead.

## Set Up the Node

Create `imu_node.py` and add it to `setup.py`. The IMU talks over I2C, where a device stores its data in numbered slots called **registers**. These numbers come from the [MPU6050 register map](https://invensense.tdk.com/wp-content/uploads/2015/02/MPU-6000-Register-Map1.pdf):

```python title="cool_rover/imu_node.py"
WAKE_REGISTER = 0x6B
ACCEL_REGISTER = 0x3B
GYRO_REGISTER = 0x43
COUNTS_PER_G = 16384.0
COUNTS_PER_DEGREE = 131.0
GRAVITY = 9.80665
```

Set up the class like your other nodes, and import `math` and `Imu` (from `sensor_msgs.msg`). Then add this to `__init__`:

```python title="cool_rover/imu_node.py"
        from smbus2 import SMBus

        self.address = self.get_parameter('address').value
        self.bus = SMBus(self.get_parameter('bus').value)

        # The MPU6050 starts asleep. Writing 0 wakes it up.
        self.bus.write_byte_data(self.address, WAKE_REGISTER, 0)
```

You also need `self.publisher`, which publishes `Imu` messages on `imu/data_raw`, and a timer that calls `self.read_and_publish` every `0.05` seconds.

Like `gpiozero`, `smbus2` gets installed on the Raspberry Pi, so this node also gives an error if you run it on your computer.

## Read the Sensor

Each reading is split across two registers, so this function joins the two halves into one number:

```python title="cool_rover/imu_node.py"
    def read_number(self, register):
        high = self.bus.read_byte_data(self.address, register)
        low = self.bus.read_byte_data(self.address, register + 1)
        value = (high << 8) | low
        # Large values are really negative numbers
        if value >= 0x8000:
            value -= 0x10000
        return value
```

X, Y, and Z are stored one after another. Since each one takes two registers, Y is at `+ 2` and Z is at `+ 4`:

```python title="cool_rover/imu_node.py"
    def read_and_publish(self):
        try:
            accel_x = self.read_number(ACCEL_REGISTER)
            gyro_x = self.read_number(GYRO_REGISTER)
            # Read Y and Z for both here
        except OSError as error:
            self.get_logger().error(f'Could not read IMU: {error}')
            return
```

## Fill In the Message

The sensor's numbers are called counts. ROS 2 expects meters per second squared for acceleration and radians per second for rotation, so you need to convert them. Here's the X axis for both, which goes at the end of `read_and_publish`:

```python title="cool_rover/imu_node.py"
        msg = Imu()
        msg.header.stamp = self.get_clock().now().to_msg()
        msg.header.frame_id = 'imu_link'
        msg.linear_acceleration.x = accel_x / COUNTS_PER_G * GRAVITY
        msg.angular_velocity.x = math.radians(gyro_x / COUNTS_PER_DEGREE)
        # -1 means "this sensor doesn't measure orientation"
        msg.orientation_covariance[0] = -1.0
```

Add the Y and Z axes, publish the message, and write your `main` function.

Build your package again when you're done. If you get stuck, compare with OrphBot's [`mpu6050_node.py`](https://github.com/SharKingStudios/orphbot-package/blob/main/orphbot/orphbot/mpu6050_node.py).

Next: [Write your autonomous routine](/guides/ros2-package-guide/autonomy/)
