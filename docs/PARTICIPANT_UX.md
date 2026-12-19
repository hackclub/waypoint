# Participant UX

The root private view is **Your Waypoint**. Its modal title is the only page title. It shows one contextual greeting, robot name with compact tracked time, and numbered stages:

1. PCB — Design the control board.
2. Chassis — Design the body of your robot.
3. Firmware — Build your starter ROS 2 package.

Unavailable stages are informative only. Available stages use `Start` until their first published session and `Continue` afterward. The recommended available stage is the only primary button.

When a build is active, replace stage selection with the current category, goal, build-thread link, finish action, and cancellation action. Never show a timer or treat a session as component completion.

Category forms have a native title, one ROSie greeting, the stable goal label “what are you working on today?”, category-specific example text, concise public-sharing notice, relevant provider guidance, direct provider/guide links, and a functional Back action.

Progress is source-oriented: total first, then PCB/Lapse, Chassis/Lapse, and Firmware/Hackatime. Submission explains the three deliverables, links requirements directly, and accurately shows whether the official form is open or human review needs changes.
