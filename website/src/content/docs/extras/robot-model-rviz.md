---
title: Robot Model in RViz
description: Optional. Show your own chassis in RViz instead of a plain set of axes.
---

This is an optional upgrade that makes RViz look nicer once your robot is running with the [IRL Guide](/guides/robot-bringup/).

## Export Your Chassis

Export your assembled chassis from CAD as an STL. Keep your editable `.step` or native CAD file in your repository too, because RViz can't use that one directly.

Make sure the front of the robot points along the X axis. Then create the folders and save the STL as `meshes/chassis.stl`:

```bash title="Ubuntu terminal"
cd ~/cool_rover_ws/src/cool_rover
mkdir -p urdf meshes
```

## Describe the Robot

Create `urdf/robot.urdf`, replacing `cool_rover` with your package name:

```xml title="urdf/robot.urdf"
<robot name="cool_rover">
  <link name="base_link">
    <visual>
      <geometry>
        <mesh filename="package://cool_rover/meshes/chassis.stl" scale="0.001 0.001 0.001" />
      </geometry>
    </visual>
  </link>
</robot>
```

Most CAD programs export STLs in millimeters, but ROS 2 uses meters. The `0.001` scale converts them.

## Install and Launch It

Add these lines to `data_files` in `setup.py`:

```python title="setup.py"
        (os.path.join('share', package_name, 'urdf'), glob('urdf/*')),
        (os.path.join('share', package_name, 'meshes'), glob('meshes/*')),
```

In `launch/bringup.launch.py`, load the file inside `generate_launch_description`, above `return`:

```python title="launch/bringup.launch.py"
    urdf_path = os.path.join(get_package_share_directory(PACKAGE), 'urdf', 'robot.urdf')
    with open(urdf_path) as urdf_file:
        robot_description = urdf_file.read()
```

Then add one more node to the list:

```python title="launch/bringup.launch.py"
        Node(
            package='robot_state_publisher',
            executable='robot_state_publisher',
            parameters=[{'robot_description': robot_description}],
        ),
```

Add the dependency to `package.xml` too:

```xml title="package.xml"
<exec_depend>robot_state_publisher</exec_depend>
```

Build the package on both the robot and your computer, since RViz loads the STL from your computer. Start bringup on the robot, then add a **RobotModel** display in RViz and set its description topic to `/robot_description`.
