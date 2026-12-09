---
title: Designing your Chassis
description: Design a custom Waypoint robot chassis in Onshape.
---

This guide uses [Onshape](https://www.onshape.com/en/) for designing the case. You can use other software, but it may be harder to follow along!


## Start the Base

To start, make a new sketch. Draw a rectangle with the same dimensions as your PCB + 0.4mm on each side to account for printing tolerances:

![Starting base sketch](../../../assets/guides/chassis-guide/sketch1.png)

Use the measuring tool in KiCAD to get these measurements:

![Base sketch measurement](../../../assets/guides/chassis-guide/measure1.png)

Next, we need a spot to put our motors. Draw out this shape with rectangles:

![Motor-mount sketch](../../../assets/guides/chassis-guide/sketchmotormount.png)

:::tip[Tip]
To make something like this in a sketch I would start with the rectangle in the center first, then work my way out from there.
:::

Next, position the set of rectangles near your PCB and draw some construction lines going across the center. Make sure it sits only on the top left area and doesnt spill into the bottom half.

![Positioning the motor mount](../../../assets/guides/chassis-guide/sketchmotorposition.png)

Using the construction lines you just created, use the mirror tool to create copies of your motor sketches.

![Mirroring the motor mount](../../../assets/guides/chassis-guide/sketchmotormirror.png)

Next, create a side profile to contain your robot parts:

![Side profile sketch](../../../assets/guides/chassis-guide/sketchside.png)

Next, add in these lines that are highlighted:

![Side profile sketch2](../../../assets/guides/chassis-guide/sketchside2.png)

(These extra lines help to isolate the walls that we want)

After this, create a new sketch on top of the one you just made and make a rectangle with the same size as the other side profile.

![Completed base sketch](../../../assets/guides/chassis-guide/sketch2.png)

Extrude your second sketch by 3mm:

![First base extrusion](../../../assets/guides/chassis-guide/extrudesketch2.png)

Extrude your first sketch by 25.5mm:

![Completed base extrusion](../../../assets/guides/chassis-guide/extrudesketch1.png)

:::tip[Tip]
I used a starting offset for this second extrude, which means the whole part is 28.5mm tall!
:::

## Add Holes for the Wheels

Start a sketch on the left side of the robot chassis and Use (also known as Project or Convert) the center point from the motor cutaway:

![Projected motor-mount line](../../../assets/guides/chassis-guide/projectmotormountline.png)

Add a 12mm circular cutout with lines extending from its edges up to the top of the chassis frame:

![Motor-cutout sketch](../../../assets/guides/chassis-guide/createmotorcutoutssketch.png)

Then extrude remove:

![First motor-cutout extrusion](../../../assets/guides/chassis-guide/extrudemotorcutouts1.png)

And extrude remove again:

![Completed motor cutouts](../../../assets/guides/chassis-guide/extrudemotorcutouts2.png)

:::tip[Tip]
Notice how I set the start and end points to a face instead of manually inputting a number!
:::

## Make Mounting Features

Create a centered rectangle and set its dimensions to match the measurements you get from your PCB. Then put pairs of circles to match your PCB with an outer diameter of 8mm and inner diameter of 3.9mm:

![PCB-mount sketch](../../../assets/guides/chassis-guide/sketchpcbmounts.png)

![PCB mounting measurement](../../../assets/guides/chassis-guide/measure2.png)

:::caution[Check this!]
Make sure the measurements match your PCB, otherwise you wont be able to connect them together!
:::

Extrude these hollow circles up 4mm:

![Completed PCB mounts](../../../assets/guides/chassis-guide/extrudepcb%20mount.png)

Next, make a new sketch and add 3.9mm mounting holes in the corners of your chassis frame:

![Sketch Mounting Holes](../../../assets/guides/chassis-guide/sketchmountingholes.png)

Extrude them down 4mm:

![Mounting-hole extrusion](../../../assets/guides/chassis-guide/extrudemountingholes.png)


## Build the Top and Battery Area

First go back to KiCAD and figure out the measurements from your button to one of the mounting holes:

![Battery feature measurement](../../../assets/guides/chassis-guide/measure3.png)

After you have this make a new sketch on the top of the chassis frame with a centered 7x7mm rectangle using those measurements. Also add in a 

![Top-plate sketch](../../../assets/guides/chassis-guide/sketchtopplate.png)


![Top plate extrusion](../../../assets/guides/chassis-guide/extrudetopplate.png)

![Battery-area extrusion](../../../assets/guides/chassis-guide/extrudebatteryarea.png)

![Battery-cover thickening and removal](../../../assets/guides/chassis-guide/thickenremovebatterycover.png)



![Battery cover](../../../assets/guides/chassis-guide/extrudebatterycover.png)


![Battery-plate mounting-hole extrusion](../../../assets/guides/chassis-guide/extrudebatteryplatemountingholes.png)

![Button sketch](../../../assets/guides/chassis-guide/buttonsketch.png)

![First button extrusion](../../../assets/guides/chassis-guide/extrudebutton.png)

![Final button extrusion](../../../assets/guides/chassis-guide/extrudebutton2.png)

## Add Wheels and Finish the Assembly

Finish the wheel features, then add the cover and button to complete the chassis.

![Wheel sketch](../../../assets/guides/chassis-guide/wheelsketch.png)

![First wheel extrusion](../../../assets/guides/chassis-guide/wheelextrude.png)

![Second wheel sketch](../../../assets/guides/chassis-guide/wheelsketch2.png)

![Completed wheel extrusion](../../../assets/guides/chassis-guide/wheelextrude2.png)

![Final assembly](../../../assets/guides/chassis-guide/finalassembly.png)

![Assembly without the top cover](../../../assets/guides/chassis-guide/finalassemblynotopcover.png)

