---
title: First Steps
description: A guide to getting started with Waypoint.
---

Hey there! Want to make your own ROS 2 robot but have no clue where to start? You're in the right place!

In this guide, we'll go over everything needed to make a simple Automated Guided Vehicle (AGV) as an example, step by step.

For a full submission, you will have to edit it to be your own (add a screen? LEDs? a manipulator? up to you!)

:::danger[Before You Begin]
If you haven't already, run `/waypoint` in the [`#waypoint`](https://api.waypoint.hackclub.com/join) channel!

It's how you will track your time and show off your progress!
:::

This process is going to be broken down into 3 parts, each explained in further detail:

1. [Control PCB Design](/guides/pcb-guide/)
   - Drawing the schematic
   - Routing the PCB
   - Defining the edges
   - Adding art!
2. [Robot Chassis Design](/guides/chassis-guide/)
   - Creating the base
   - Adding Motor Mounts
   - Adding PCB Mounts
   - Creating the top plate
3. [Creating a ROS 2 Package](/guides/ros2-package-guide/)
   - Learning the ROS 2 basics
   - Creating a package and workspace
   - Writing the motor, odometry, and IMU nodes
   - Designing an autonomous routine

Once those three main pieces are designed, head to [Submitting Your Robot](/guides/submission-requirements/) to send in your design! Once your kit arrives and your robot is built, the [IRL Guide](/guides/robot-bringup/) will help you put your code on it and drive it for the first time!
