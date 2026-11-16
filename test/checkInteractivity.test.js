import { join } from "path";

import puppeteer from "puppeteer";

import "./test.js";


const TEST_NAME = "checkInteractivity";
const TESTS = [
    {
        name: "ariaDisabled",
        check: "ariaDisabled",
        expected: false
    },
    {
        name: "ariaDisabled.parent",
        check: "ariaDisabled",
        expected: false,
        variants: [
            {
                options: { skipParentChecks: true },
                expected: false
            }
        ]
    },
    {
        name: "ariaDisabled.slot",
        check: "ariaDisabled",
        expected: false
    },
    {
        name: "ariaDisabled.unfocusable.true",
        check: "ariaDisabled",
        expected: true
    },
    {
        name: "ariaHidden",
        check: "ariaHidden",
        expected: false
    },
    {
        name: "ariaHidden.slot",
        check: "ariaHidden",
        expected: false
    },
    {
        name: "ariaHidden.parent",
        check: "ariaHidden",
        expected: false,
        variants: [
            {
                options: { skipParentChecks: true },
                expected: true
            }
        ]
    },
    {
        name: "clipped.true.1",
        check: "clipped",
        expected: true
    },
    {
        name: "clipped.true.2",
        check: "clipped",
        expected: true
    },
    {
        name: "clipped.true.3",
        check: "clipped",
        expected: true
    },
    {
        name: "clipped.true.4",
        check: "clipped",
        expected: true
    },
    {
        name: "clipped.false.1",
        check: "clipped",
        expected: false
    },
    {
        name: "clipped.false.2",
        check: "clipped",
        expected: false
    },
    {
        name: "clipped.false.3",
        check: "clipped",
        expected: false
    },
    {
        name: "clipped.slot",
        check: "clipped",
        expected: false
    },
    {
        name: "clipped.hidden.true",
        check: "clipped",
        expected: true
    },
    {
        name: "clipped.hidden.false",
        check: "clipped",
        expected: false
    },
    {
        name: "clipped.inline.true",
        check: "clipped",
        expected: true
    },
    {
        name: "clipped.rtl.true",
        check: "clipped",
        expected: true
    },
    {
        name: "clipped.rtl.false",
        check: "clipped",
        expected: false
    },
    {
        name: "clipped.reverse.true",
        check: "clipped",
        expected: true
    },
    {
        name: "clipped.viewport.true",
        check: "clipped",
        expected: true
    },
    {
        name: "clipped.fixed.transform.true",
        check: "clipped",
        expected: true
    },
    {
        name: "clipped.fixed.false",
        check: "clipped",
        expected: false
    },
    {
        name: "clipped.display-contents.true",
        check: "clipped",
        expected: true
    },
    {
        name: "clipped.area.true",
        check: "clipped",
        expected: true
    },
    {
        name: "clipped.clip-margin.true",
        check: "clipped",
        expected: true
    },
    {
        name: "clipped.clip-margin.false",
        check: "clipped",
        expected: false
    },
    {
        name: "clipped.scaled.true",
        check: "clipped",
        expected: true
    },
    {
        name: "collapsed",
        check: "collapsed",
        expected: false
    },
    {
        name: "collapsed.overflow",
        check: "collapsed",
        expected: true
    },
    {
        name: "collapsed.pseudo.true",
        check: "collapsed",
        expected: true
    },
    {
        name: "collapsed.unrendered",
        check: "collapsed",
        expected: false
    },
    {
        name: "disabled",
        check: "disabled",
        expected: false
    },
    {
        name: "disabled.fieldset",
        check: "disabled",
        expected: false,
        variants: [
            {
                options: { skipParentChecks: true },
                expected: false
            }
        ]
    },
    {
        name: "disabled.arbitrary",
        check: "disabled",
        expected: true
    },
    {
        name: "disabled.aria.true",
        check: "disabled",
        expected: true
    },
    {
        name: "disabled.button.contents",
        check: "disabled",
        expected: false,
        variants: [
            {
                options: { skipParentChecks: true },
                expected: true
            }
        ]
    },
    {
        name: "disabled.optgroup",
        check: "disabled",
        expected: false
    },
    {
        name: "disabled.fieldset.legend.true",
        check: "disabled",
        expected: true
    },
    {
        name: "disabled.clobbered.true",
        check: "disabled",
        expected: true
    },
    {
        name: "disconnected",
        check: "disconnected",
        expected: false
    },
    {
        name: "hidden.true.1",
        check: "hidden",
        expected: true
    },
    {
        name: "hidden.true.2",
        check: "hidden",
        expected: true
    },
    {
        name: "hidden.false",
        check: "hidden",
        expected: false
    },
    {
        name: "hidden.slot",
        check: "hidden",
        expected: false
    },
    {
        name: "hidden.parent",
        check: "hidden",
        expected: false,
        variants: [
            {
                options: { skipParentChecks: true },
                expected: true
            }
        ]
    },
    {
        name: "hidden.frame",
        check: "hidden",
        expected: false
    },
    {
        name: "inert",
        check: "inert",
        expected: false
    },
    {
        name: "inert.slot",
        check: "inert",
        expected: false
    },
    {
        name: "inert.parent",
        check: "inert",
        expected: false,
        variants: [
            {
                options: { skipParentChecks: true },
                expected: true
            }
        ]
    },
    {
        name: "invisible.visibility",
        check: "invisible",
        expected: false
    },
    {
        name: "invisible.restore.true",
        check: "invisible",
        expected: true
    },
    {
        name: "invisible.restore.false",
        check: "invisible",
        expected: false,
        variants: [
            {
                options: { skipParentChecks: true },
                expected: false
            }
        ]
    },
    {
        name: "modalBlocked.true.1",
        check: "modalBlocked",
        expected: true
    },
    {
        name: "modalBlocked.true.2",
        check: "modalBlocked",
        expected: true
    },
    {
        name: "modalBlocked.false",
        check: "modalBlocked",
        expected: false
    },
    {
        name: "modalBlocked.shadow.true",
        check: "modalBlocked",
        expected: true
    },
    {
        name: "modalBlocked.shadow.false",
        check: "modalBlocked",
        expected: false
    },
    {
        name: "modalBlocked.closed",
        check: "modalBlocked",
        expected: false
    },
    {
        name: "modalBlocked.frame",
        check: "modalBlocked",
        expected: false
    },
    {
        name: "modalBlocked.clobbered",
        check: "modalBlocked",
        expected: false
    },
    {
        name: "modalBlocked.nested",
        check: "modalBlocked",
        expected: false
    },
    {
        name: "modalBlocked.nested.true",
        check: "modalBlocked",
        expected: true
    },
    {
        name: "notElement",
        check: "notElement",
        expected: false
    },
    {
        name: "notElement.clobbered.true",
        check: "notElement",
        expected: true
    },
    {
        name: "occluded.false",
        check: "occluded",
        expected: false
    },
    {
        name: "occluded.true.1",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.true.2",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.shadow.false",
        check: "occluded",
        expected: false
    },
    {
        name: "occluded.slot.true",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.slot.scroll.true",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.strip.true",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.stacked.false",
        check: "occluded",
        expected: false
    },
    {
        name: "occluded.rounded.true",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.clipped.true",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.clip-path.true",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.fixed.true",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.sticky.true",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.sticky.covered.true",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.sticky.container.true",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.smooth.true",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.frame.true",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.label.true",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.control.true",
        check: "occluded",
        expected: true
    },
    {
        name: "occluded.surface",
        check: "occluded",
        expected: false,
        isContent: true
    },
    {
        name: "occluded.viewport",
        check: "occluded",
        expected: true,
        variants: [
            {
                checks: { offViewport: true },
                expected: false
            }
        ]
    },
    {
        name: "occluded.container",
        check: "occluded",
        expected: true,
        variants: [
            {
                checks: { offScrolled: true },
                expected: false
            }
        ]
    },
    {
        name: "offScrolled.false",
        check: "offScrolled",
        expected: false
    },
    {
        name: "offScrolled.true",
        check: "offScrolled",
        expected: true
    },
    {
        name: "offViewport.false",
        check: "offViewport",
        expected: false
    },
    {
        name: "offViewport.true",
        check: "offViewport",
        expected: true
    },
    {
        name: "transparent",
        check: "transparent",
        expected: false
    },
    {
        name: "transparent.self",
        check: "transparent",
        expected: false,
        variants: [
            {
                options: { skipParentChecks: true },
                expected: false
            }
        ]
    },
    {
        name: "transparent.parent",
        check: "transparent",
        expected: false,
        variants: [
            {
                options: { skipParentChecks: true },
                expected: true
            }
        ]
    },
    {
        name: "transparent.slot",
        check: "transparent",
        expected: false
    },
    {
        name: "transparent.modal.true",
        check: "transparent",
        expected: true
    },
    {
        name: "transparent.popover.true",
        check: "transparent",
        expected: true
    },
    {
        name: "unclickable",
        check: "unclickable",
        expected: false,
        isContent: false
    },
    {
        name: "unclickable.restore.true",
        check: "unclickable",
        expected: true
    },
    {
        name: "unclickable.restore.false",
        check: "unclickable",
        expected: false,
        isContent: false
    },
    {
        name: "unclickable.control",
        check: "unclickable",
        expected: false,
        isContent: false
    },
    {
        name: "unclickable.control.true",
        check: "unclickable",
        expected: true
    },
    {
        name: "unclickable.content",
        check: "unclickable",
        expected: false,
        isContent: true
    },
    {
        name: "unclickable.invisible",
        check: "unclickable",
        expected: false,
        isContent: false
    },
    {
        name: "unrendered.display",
        check: "unrendered",
        expected: false
    },
    {
        name: "unrendered.opacity.true",
        check: "unrendered",
        expected: true
    },
    {
        name: "unrendered.slot",
        check: "unrendered",
        expected: false
    },
    {
        name: "unrendered.parent",
        check: "unrendered",
        expected: false,
        variants: [
            {
                options: { skipParentChecks: true },
                expected: true
            }
        ]
    },
    {
        name: "unrendered.details",
        check: "unrendered",
        expected: false,
        variants: [
            {
                options: { skipParentChecks: true },
                expected: false
            }
        ]
    },
    {
        name: "unrendered.details.summary.true",
        check: "unrendered",
        expected: true
    },
    {
        name: "unrendered.unassigned",
        check: "unrendered",
        expected: false,
        variants: [
            {
                options: { skipParentChecks: true },
                expected: false
            }
        ]
    },
    {
        name: "unrendered.shadow.true",
        check: "unrendered",
        expected: true,
        variants: [
            {
                options: { skipParentChecks: true },
                expected: true
            }
        ]
    },
    {
        name: "unrendered.svg",
        check: "unrendered",
        expected: false
    },
    {
        name: "unrendered.content-visibility",
        check: "unrendered",
        expected: false,
        variants: [
            {
                options: { skipParentChecks: true },
                expected: false
            }
        ]
    },
    {
        name: "unrendered.content-visibility.self.true",
        check: "unrendered",
        expected: true
    },
    {
        name: "unrendered.area.true",
        check: "unrendered",
        expected: true
    },
    {
        name: "unrendered.area.false",
        check: "unrendered",
        expected: false
    }
];


test("checkInteractivity()", async () => {
    await Promise.all(
        TESTS
            .map(async reference => {
                const testFileURL = `file://${
                    join(import.meta.dirname, TEST_NAME, `${reference.name}.test.html`)
                }`;

                // Base case and variants (options, additionally enabled checks) share one page load
                const cases = [
                    {
                        expected: reference.expected,
                        ...("isContent" in reference) ? { isContent: reference.isContent } : {}
                    },
                    ...(reference.variants ?? [])
                ]
                    .map(testCase => ({
                        options: {},
                        checks: {},

                        ...testCase
                    }));

                const returnValues = await runBrowser(testFileURL, async (check, variantList) => {
                    const TARGET_ELEMENT_KEY = "TARGET";

                    return variantList
                        .map(({ options, checks }) => {
                            try {
                                return {
                                    result: window.IsInteractive.checkInteractivity(
                                        window[TARGET_ELEMENT_KEY]
                                        ?? document.querySelector(`#${TARGET_ELEMENT_KEY}`),
                                        {
                                            clipped: false,
                                            collapsed: false,
                                            disabled: false,
                                            disconnected: false,
                                            hidden: false,
                                            inert: false,
                                            invisible: false,
                                            modalBlocked: false,
                                            occluded: false,
                                            unclickable: false,
                                            unrendered: false,
                                            ariaHidden: false,
                                            ariaDisabled: false,
                                            transparent: false,
                                            offScrolled: false,
                                            offViewport: false,

                                            // only enable tested (and variant) checks
                                            ...checks,
                                            [ check ]: true,
                                        },
                                        options
                                    )
                                };
                            } catch(err) {
                                return {
                                    error: err?.message || String(err)
                                };
                            }
                        });
                }, [ reference.check, cases.map(testCase => ({ options: testCase.options, checks: testCase.checks })) ]);

                cases
                    .forEach((testCase, index) => {
                        const returnValue = returnValues[index];
                        const variant = { ...testCase.options, ...testCase.checks };
                        const label = Object.keys(variant).length
                            ? `${reference.name} ${JSON.stringify(variant)}`
                            : reference.name;

                        if(returnValue.error) {
                            console.error(`\x1b[31m${returnValue.error}\x1b[0m`);

                            process.exit(2);
                        }

                        console.log(`\x1b[2m• '${label}'\x1b[0m`);

                        const actual = returnValue.result;

                        if(!("isInteractive" in actual)) throw new SyntaxError(`Invalid test value (actual): ${String(actual)}`);

                        assertEqual(
                            actual.isInteractive,
                            testCase.expected,
                            `${label}: Element is${!actual.isInteractive ? " not" : ""} interactive`
                        );

                        (!actual.isInteractive && !testCase.expected)
                            && assertEqual(
                                actual.reason,
                                reference.check,
                                `${label}: Invalid failure reason: '${actual.reason}'`
                            );

                        ("isContent" in testCase)
                            && assertEqual(
                                !!actual.isContent,
                                testCase.isContent,
                                `${label}: Element is${!actual.isContent ? " not" : ""} content`
                            );
                    });
            })
    );
});