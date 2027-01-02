# Participant UX

The root private view is **Your Waypoint**. Its modal title is the only page title. It shows one contextual greeting, robot name with compact tracked time, and numbered stages:

The public website's **Join #waypoint** link opens Hack Club Auth and returns to `#waypoint` after authorization. Hack Club manages workspace and channel access. Running `/waypoint` also adds the person to `#waypoint` and `#waypoint-announcements`, and joining `#waypoint` adds them to `#waypoint-announcements`. ROSie sends one private welcome after a `#waypoint` membership event. The website flow does not create a robot or complete Waypoint setup. In Slack, Hack Club Auth, Hackatime, Lapse, and a robot name remain the required onboarding sequence before building. Eligibility is checked when the participant opens the official final submission, never before they can join, read guides, or complete onboarding.

1. PCB — Design the control board.
2. Chassis — Design the body of your robot.
3. Firmware — Build your starter ROS 2 package.

Unavailable stages are informative only. Available stages use `Start` until their first published session and `Continue` afterward. The recommended available stage is the only primary button. Buttons that open a menu show ROSie's loading screen first, then fill it in place.

When a build is active, replace stage selection with the current category, goal, build-thread link, finish action, and cancellation action. Never show a timer or treat a session as component completion.

Category forms have a native title, one ROSie greeting, the stable goal label “what are you working on today?”, category-specific example text, concise public-sharing notice, relevant provider guidance, direct provider/guide links, and a functional Back action.

Lapse shows its own approval errors, and Waypoint is never told about them. Choosing Connect Lapse, in setup or in Settings, therefore updates the menu to add an **Open Lapse to sign out** link beside a fresh connect button. Before that first attempt the help stays hidden, and a successful connection still replaces the menu with the next step. Each click starts a new ten-minute attempt.

Finishing a build is thread-native. Finish building posts a temporary ROSie reply in the existing public build thread, then edits it into a question. The owner's next written reply is their public build update, including one with a screenshot attached or one also sent to the channel. PCB and Chassis prompts also offer a private Attach Lapse button; the written update and private recording may arrive in either order. Firmware completes from the written reply and refreshes the full linked Hackatime total. ROSie edits its one prompt through loading, waiting, error, and celebration states rather than reposting the participant's message.

Progress is source-oriented: total first, then PCB/Lapse, Chassis/Lapse, and Firmware/Hackatime. Submission explains the three deliverables, links requirements directly, and accurately shows whether the official form is open or human review needs changes.
