# Apartment Usability Tester

This tool is developed for conducting a usability test of a complex apartment layout. The purpose is to log the route taken by the participant through the layout and the duration of time spent at each point on the route when attempting the task of reaching a goal room.

### Structure

Internally, the apartment layout is represented as an undirected graph with labelled edges. The vertices correspond to each segments or places of the layout at which the time elapsed is measured, such as corridors, staircases, and hallways. The edges represent transitions between the vertices, such as doors or turns, and are labelled by the corresponding decision for taking each transition, for instance, taking a first or second left turn, or taking the green or red door. The graph is represented in JSON format as an adjacency list of nodes, with the start and goal node also specified.

### How to use

First, input the name of the participant and click start experiment when ready. At each decision taken by the participant, press the corresponding button to move to the next adjacent vertex. The previous vertex, the next vertex, the transition taken, and the time elapsed at the previous vertex are all automatically logged. The experiment automatically ends when the goal vertex is reached and a CSV file is downloaded with the logged data. The file name includes the participant name specified at the start of the experiment.