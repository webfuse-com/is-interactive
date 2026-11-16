import { readFile, writeFile } from "fs/promises";
import { join } from "path";

import "./test.js";


const TEST_NAME = "filterInteractive";
const TESTS = [
    {
        name: "document"
    },
    {
        name: "subtree"
    },
    {
        name: "shadow-dom"
    },
    {
        name: "scrolled"
    },
    {
        name: "modal"
    },
    {
        name: "modal.shadow"
    },
    {
        name: "details",
        elementOverrideChecks: {   // only 'unrendered' can filter buttons
            "button": {
                clipped: false,
                collapsed: false,
                occluded: false
            }
        }
    },
    {
        name: "unassigned",
        elementOverrideChecks: {   // only 'unrendered' can filter buttons
            "button": {
                clipped: false,
                collapsed: false,
                occluded: false
            }
        }
    },
    {
        name: "skip-parent.nested",
        checks: { transparent: true }
    },
    {
        name: "skip-parent.rescue",
        checks: { transparent: true }
    },
    {
        name: "skip-parent.slot",
        checks: { transparent: true }
    },
    {
        name: "skip-parent.unclickable",
        checks: { transparent: true }
    },
    {
        name: "visibility"
    },
    {
        name: "skip-parent.override",
        checks: { transparent: true },
        elementOverrideChecks: {
            "div": {
                transparent: false
            },
            "button": {
                transparent: true
            }
        }
    },
    {
        name: "transparent"
    },
    {
        name: "transparent.modal",
        checks: { transparent: true }
    },
    {
        name: "styled-controls",
        defaultElementOverrideChecks: true
    },
    {
        name: "frame"
    },
    {
        name: "shadow.closed"
    },
    {
        name: "root.hidden"
    },
    {
        name: "sticky"
    },
    {
        name: "scrolled.container",
        checks: { offScrolled: false }
    },
    {
        name: "unwrap"
    },
    {
        name: "disabled"
    },
    {
        name: "disabled.root"
    },
    {
        name: "disabled.slot"
    },
    {
        name: "hidden-input",
        checks: { transparent: true },
        defaultElementOverrideChecks: true
    },
    {
        name: "inert.modal"
    },
    {
        name: "transparent.popover",
        checks: { transparent: true }
    },
    {
        name: "shadow.host"
    },
    {
        name: "frame.filtered",
        checks: { transparent: true }
    },
    // Filtered in place: as a copy
    {
        name: "document.in-place",
        source: "document",
        inPlace: true
    },
    {
        name: "frame.in-place",
        source: "frame",
        inPlace: true
    },
    {
        name: "disabled.in-place",
        source: "disabled",
        inPlace: true
    }
];


function formatHTML(html) {
    const indentation = " ".repeat(4);

    html = html.replace(/>\s+</g, "><").trim();

    const tokens = html.match(/<!--[\s\S]*?-->|<\/?[^>]+>|[^<]+/g) || [];
    const output = [];

    let indent = 0;

    for(let token of tokens) {
        token = token.trim();

        if(!token) continue;

        const isClosingTag = /^<\//.test(token);
        const isOpeningTag =
            /^<[^!/][^>]*>$/.test(token) &&
            !/\/>$/.test(token) &&
            !isClosingTag;
        const isVoidTag = /^<(area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr)\b/i.test(token);
        const isInlinePair = /^<[^/!][^>]*>.*<\/[^>]+>$/.test(token);

        if(isClosingTag) {
            indent--;
        }

        output.push(indentation.repeat(Math.max(indent, 0)) + token);

        if(
            isOpeningTag &&
            !isVoidTag &&
            !isInlinePair
        ) {
            indent++;
        }
    }

    return output.join("\n");
}

function normalizeHTML(html) {
    return html
        .replace(/>\s+/g, '>')
        .replace(/\s+</g, '<')
        .replace(/\s+/g, ' ')
        .trim();
}


test("filterInteractive()", async () => {
    await Promise.all(
        TESTS
            .map(async reference => {
                const testFileURL = `file://${join(import.meta.dirname, TEST_NAME, `${reference.source ?? reference.name}.test.html`)}`;

                const returnValue = await runBrowser(testFileURL, async (elementOverrideChecks, checks, defaultElementOverrideChecks, isInPlace) => {
                    const TARGET_ELEMENT_KEY = "TARGET";

                    try {
                        const dom = (
                            window[TARGET_ELEMENT_KEY]
                            ?? document.querySelector(`#${TARGET_ELEMENT_KEY}`)
                        )
                            ?? document;
                        const filtered = window.IsInteractive.filterInteractive(
                            dom,
                            {
                                ariaHidden: true,
                                offScrolled: true,
                                offViewport: false,

                                ...checks
                            },
                            defaultElementOverrideChecks ? undefined : elementOverrideChecks ?? {   // per-element overrides
                                "input": {
                                    clipped: false,   // as default
                                    collapsed: false,   // as default
                                    invisible: false,   // as default
                                    occluded: false,    // as default
                                    transparent: false, // as default
                                    unrendered: false,  // as default
                                    offScrolled: false,
                                },
                                "select": {
                                    clipped: false,   // as default
                                    collapsed: false,   // as default
                                    invisible: false,   // as default
                                    occluded: false,    // as default
                                    transparent: false, // as default
                                    unrendered: false,  // as default
                                    offScrolled: false,
                                },
                                "span": {
                                    ariaHidden: false
                                }
                            },
                            isInPlace ? dom : null,
                            (element, reason) => console.debug(element, reason)
                        );

                        if(isInPlace && (filtered !== ((dom === document) ? document.documentElement : dom))) {
                            throw new Error("Filtered root is not the live root");
                        }

                        // Frame documents are filtered in place as well, yet not serialized along with the frame
                        const snapshot = element => {
                            const clone = element.cloneNode(true);
                            const cloneFrames = clone.querySelectorAll("iframe, frame");

                            element.querySelectorAll("iframe, frame")
                                .forEach((frame, index) => {
                                    frame.contentDocument?.documentElement
                                        && cloneFrames[index].appendChild(snapshot(frame.contentDocument.documentElement));
                                });

                            return clone;
                        };

                        const wrapper = document.createElement('div');

                        wrapper.appendChild(isInPlace ? snapshot(filtered) : filtered);

                        return {
                            result: wrapper.getHTML({
                                serializableShadowRoots: true
                            })
                        };
                    } catch (err) {
                        return {
                            error: err?.message || String(err)
                        };
                    }
                }, [ reference.elementOverrideChecks ?? null, reference.checks ?? {}, !!reference.defaultElementOverrideChecks, !!reference.inPlace ]);

                if (returnValue.error) {
                    console.error(`\x1b[31m${returnValue.error}\x1b[0m`);

                    process.exit(2);
                }

                console.log(`\x1b[2m• '${reference.name}'\x1b[0m`);

                const actual = returnValue.result;

                await writeFile(
                    join(import.meta.dirname, TEST_NAME, `${reference.name}.actual.test.html`),
                    formatHTML(actual)
                );

                assertEqual(
                    normalizeHTML(actual),
                    normalizeHTML(
                        (await readFile(
                            join(import.meta.dirname, TEST_NAME, `${reference.source ?? reference.name}.expected.test.html`))
                        ).toString()
                    ),
                    "Invalid filtered DOM"
                );
            })
    );
});