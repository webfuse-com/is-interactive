import { join } from "path";

import "./test.js";


const TEST_NAME = "scrollEvents";


test("scroll events", async () => {
    const testFileURL = `file://${join(import.meta.dirname, TEST_NAME, "scroll.test.html")}`;

    const returnValue = await runBrowser(testFileURL, async () => {
        const nextFrames = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));

        const readPositions = () => [ container.scrollTop, reversed.scrollLeft, window.scrollX, window.scrollY ];

        const container = document.querySelector("#CONTAINER");
        const target = document.querySelector("#TARGET");
        const reversed = document.querySelector("#REVERSED");
        const reversedTarget = document.querySelector("#REVERSED_TARGET");
        const events = {
            container: 0,
            document: 0,
            reversed: 0
        };

        try {
            container.addEventListener("scroll", () => events.container++);
            container.addEventListener("scrollend", () => events.container++);
            document.addEventListener("scroll", () => events.document++);
            document.addEventListener("scrollend", () => events.document++);
            reversed.addEventListener("scroll", () => events.reversed++);
            reversed.addEventListener("scrollend", () => events.reversed++);

            const positions = readPositions();

            // Both scroll the containers and the window temporarily (reversed axis probed for its origin)
            window.IsInteractive.checkInteractivity(target);
            window.IsInteractive.checkInteractivity(reversedTarget);
            window.IsInteractive.filterInteractive(document);

            const restoredPositions = readPositions();

            await nextFrames();

            const temporary = { ...events };

            window.IsInteractive.checkInteractivity(target);

            // Genuine scroll within the same frame
            container.scrollTop = 10;

            await nextFrames();

            return {
                result: {
                    temporary,
                    genuine: events.container - temporary.container,
                    positions,
                    restoredPositions
                }
            };
        } catch(err) {
            return {
                error: err?.message || String(err)
            };
        }
    });

    if(returnValue.error) {
        console.error(`\x1b[31m${returnValue.error}\x1b[0m`);

        process.exit(2);
    }

    console.log(`\x1b[2m• 'scroll'\x1b[0m`);

    assertEqual(
        returnValue.result.temporary,
        { container: 0, document: 0, reversed: 0 },
        "Scroll events of temporary scrolling are not suppressed"
    );
    assertEqual(
        returnValue.result.restoredPositions,
        returnValue.result.positions,
        "Scroll positions of temporary scrolling are not restored"
    );
    assertEqual(
        returnValue.result.genuine,
        2,
        "Scroll events of genuine scrolling are suppressed"
    );
});
