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

Next, press `M` to open the trim tool and click on the lines that remain on the inside, so that only the outline is left. You may need to click a line a couple of times, since this shape is made up of overlapping shapes.

Trimming also removes a number of constraints and 2 of the dimensions. To add the constraints back, press `V` and then click a vertical line to add a vertical constraint to it, and do this for all of the vertical lines (like the highlighted one). Then do the same for all of the horizontal lines by pressing `H` and clicking each one. Once that's done, add back the 2 dimensions that got removed:

![Trimmed motor-mount sketch](../../../assets/guides/chassis-guide/sketchmotormounttrim.png)

:::tip[Tip]
You can use the trim tool to create practically any shape you want by combining other shapes!
:::

Next, position the set of rectangles near your PCB and draw some construction lines going across the center. Make sure it sits only on the top left area and doesnt spill into the bottom half.

![Positioning the motor mount](../../../assets/guides/chassis-guide/sketchmotorposition.png)

Using the construction lines you just created, use the mirror tool to create copies of your motor sketches.

![Mirroring the motor mount](../../../assets/guides/chassis-guide/sketchmotormirror.png)

Next, create a side profile to contain your robot parts:

![Side profile sketch](../../../assets/guides/chassis-guide/sketchside.png)
(press r to create a centered rectangle)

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

After you have this make a new sketch on the top of the chassis frame with a centered 7x7mm rectangle using those measurements. Also add in a 3.5mm hole over each of the four corner mounting holes. 

:::tip[Tip]
These are slightly smaller than the 3.9mm holes in the base because the screws pass through here, while the base holes fit heat-set inserts.
:::

In the same sketch, draw the battery area at the back of the chassis:

- Draw a rectangle from the back edge of the chassis to the inside wall, with its sides lined up with the ends of the wheel cutouts.
- Add a line 10mm in from each side, and another line 5mm in from the back edge, to make the battery pocket in the middle.
- On each 10mm strip, add a 3.5mm circle and a 3.9mm circle with the same center, 8mm from the back edge and 5mm from the side of the pocket.

![Top-plate sketch](../../../assets/guides/chassis-guide/sketchtopplate.png)

Extrude the top plate up 3mm as a new part. Select everything except the button square, the corner holes, and the battery area:

![Top plate extrusion](../../../assets/guides/chassis-guide/extrudetopplate.png)

Hide the top plate, then extrude remove the battery pocket down 25.5mm with only the base in the merge scope:

![Battery-area extrusion](../../../assets/guides/chassis-guide/extrudebatteryarea.png)

Next, make the battery cover by extruding the whole battery area up 3mm as another new part. Include the rings between the 3.5mm and 3.9mm circles, but leave the 3.5mm holes empty:

![Battery cover](../../../assets/guides/chassis-guide/extrudebatterycover.png)

Use the Thicken tool set to Remove to shave 0.2mm off the three sides of the cover that touch the top plate:

![Battery-cover thickening and removal](../../../assets/guides/chassis-guide/thickenremovebatterycover.png)

:::tip[Tip]
This small gap accounts for printing tolerances, so the cover can come out when you need to swap the battery!
:::

Now extrude remove the two battery cover holes 4mm down into the base. Select both the 3.5mm circles and the rings around them this time, so that the holes in the base are 3.9mm wide:

![Battery-plate mounting-hole extrusion](../../../assets/guides/chassis-guide/extrudebatteryplatemountingholes.png)

The last part for the top is a button cap that lets you press the power button through the top plate. In a new Part Studio, sketch a 6.7mm square with a 3mm square centered inside it:

![Button sketch](../../../assets/guides/chassis-guide/buttonsketch.png)

Extrude both squares up 14mm:

![First button extrusion](../../../assets/guides/chassis-guide/extrudebutton.png)

Then extrude remove just the inner square by 3mm, which makes a pocket that fits over the button on your PCB:

![Final button extrusion](../../../assets/guides/chassis-guide/extrudebutton2.png)

## Add Wheels and Finish the Assembly

Finish the wheel features, then add the cover and button to complete the chassis.

Make another new Part Studio for the wheel and sketch a 48mm circle:

![Wheel sketch](../../../assets/guides/chassis-guide/wheelsketch.png)

Extrude it by 20mm:

![First wheel extrusion](../../../assets/guides/chassis-guide/wheelextrude.png)

Next, start a sketch on one of the flat faces of the wheel to make the hub that slides onto the motor shaft. Draw a 10mm circle, then a centered construction rectangle that is 3.6mm wide and 4.025mm tall. Draw a second circle through the corners of the rectangle, and make the two 4.025mm sides solid lines:

![Second wheel sketch](../../../assets/guides/chassis-guide/wheelsketch2.png)

Extrude the hub out by 7mm, leaving the slot in the middle empty:

![Completed wheel extrusion](../../../assets/guides/chassis-guide/wheelextrude2.png)

Finally, create an assembly and insert the base, top plate, battery cover, button, and four copies of the wheel. Use mates to put each part in place:

![Final assembly](../../../assets/guides/chassis-guide/finalassembly.png)

Hide the top plate and battery cover to check the inside. If you import your PCB and motors too, you can make sure that nothing overlaps and that the wheel hubs line up with the motor shafts:

![Assembly without the top cover](../../../assets/guides/chassis-guide/finalassemblynotopcover.png)

## Next Steps

We just made a pretty cool chassis, but obviously there's a lot cooler stuff out there - that's up to you to figure out!

Look around at other robot designs and reverse engineer it from there. For example, my own robot design is actually in the repository [here](https://github.com/hackclub/waypoint/tree/main/extras/Orphbot)! It has:

- A Servo Arm
- 1 0.96 OLED
- SK6812 LEDs providing underglow
- Cool designs on the top plate

Everything is fully open source, so you can try and reverse engineer from there. This process applies to practically everything else.

If you need help with an idea, ask in `#waypoint` on Slack!