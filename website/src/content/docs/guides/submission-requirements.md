---
title: Submitting Your Robot
description: Organize your files, write your README, and send in your Waypoint robot.
---

*Finally* finished designing your robot? Nice work! Here's how to get it ready to ship.

### 1. Organize Your Files

Put everything in one public GitHub repository, with a folder for each part of your robot:

```text title="Your repository"
CAD/         your full robot as a .STEP or .F3D
PCB/         your KiCad project and Gerbers
Firmware/    your ROS 2 package
BOM.csv      your parts list
README.md
```

- **CAD:** the complete assembled robot, including the PCB. An STL can't be edited, so it doesn't count.
- **PCB:** your `.kicad_pro`, `.kicad_sch`, and `.kicad_pcb` files, plus a `.zip` of your Gerbers. Gerbers are the files a manufacturer uses to make your board.
- **Firmware:** your package folder, `~/cool_rover_ws/src/cool_rover`. You don't need the workspace's `build`, `install`, or `log` folders.
- **BOM:** every part in your robot, with specific part names. Check it against the [Approved Parts](/guides/approved-parts/).

New to GitHub? Here's how to [create a repository](https://docs.github.com/en/repositories/creating-and-managing-repositories/creating-a-new-repository).

:::tip[On Windows?]
Run `cd ~/cool_rover_ws/src && explorer.exe .` in Ubuntu to open your package in File Explorer, then copy it into your repository.
:::

### 2. Write Your README

Your README shows people what you made! It needs:

- What your robot does and what makes it yours
- A screenshot of the whole robot
- A screenshot of your schematic
- A screenshot of your PCB
- A link to your CAD if you used Onshape. Make sure it's set to public!
- Your BOM, or a link to it

Add anything else you want. Renders, the story behind it, a joke, whatever makes it feel like your project.

### 3. Compare With an Example

[OrphBot](https://github.com/hackclub/waypoint/tree/main/extras/Orphbot) is the example Waypoint robot. Take a look at how its folders and README are set up.

### 4. Submit It

Open Waypoint in Slack and fill out the submission form. If anything is unclear, ask in `#waypoint`!

## After You Submit

A reviewer will look at your robot, along with your Hackatime and Lapse hours. If something needs to change, you'll get feedback and can submit again.

Once you're approved, you'll get your kit! Then head to the [IRL Guide](/guides/robot-bringup/) to bring your robot to life! If you have concerns, ask in Slack before ordering your PCB.
