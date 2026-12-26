import { fullName } from "../answer";
import type { Event, Screen, State } from "../state";
import { Framed, Heading, Loading, Page, PhotoButton, Sheet, Strip } from "./paper";
import { Tag } from "./tag";

type Props = { screen: Screen; state: State; send: (event: Event) => void };

function Welcome({ send }: Pick<Props, "send">) {
  return (
    <Page>
      <h1>Pricey 2.0</h1>
      <Framed><p>Point your camera at a thing, tap it, and see what it costs.</p></Framed>
      <p>For passengers, not drivers. Never use it while you drive.</p>
      <p>Your phone works out what it sees. When it is not sure, a picture of the item you tapped may be sent to Claude, an AI service. That includes anything on the item’s screen.</p>
      <div className="actions"><button type="button" className="press" onClick={() => send({ type: "start" })}>Open the camera</button></div>
      <p className="quiet">The first time, this downloads about 45 MB.</p>
    </Page>
  );
}

function NoCamera({ state, send }: Omit<Props, "screen">) {
  return (
    <Page>
      {state.camera === "refused" && (
        <>
          <Heading>The camera is off for this site</Heading>
          <p>To turn it on in Safari on an iPhone:</p>
          <ol className="steps">
            <li>Tap the button beside the web address, then the three dots.</li>
            <li>Tap Camera, then Allow.</li>
            <li>Try the camera again here, or reload the page.</li>
          </ol>
          <p>No Camera there? Open the Settings app, then Apps, Safari, Camera, and choose Ask. In another browser, tap the icon beside the web address and look for Permissions.</p>
        </>
      )}
      {state.camera === "missing" && <><Heading>No camera here</Heading><p>This site can’t find a camera on this device. Open it on a phone, or choose a photo.</p></>}
      {state.camera === "busy" && <><Heading>The camera stopped</Heading><p>Another app may be using it. Close that app, then try again.</p></>}
      {state.note?.what === "photo" && <p role="alert">That photo did not open. Try it again, or choose another one.</p>}
      <div className="actions">
        <PhotoButton main onPhoto={(file) => send({ type: "photo", file })}>Choose a photo</PhotoButton>
        <button type="button" className="plain" onClick={() => send({ type: "try-camera" })}>Try the camera again</button>
      </div>
      {state.finder === "loading" && <Loading percent={state.percent} />}
    </Page>
  );
}

const failures = {
  offline: ["No connection", "Your picture is still here. Check the connection, then try again."],
  server: ["The price lookup failed", "Your picture is still here. Try again in a moment."],
  finder: ["That did not work", "Your phone could not look at the picture. Try again."],
} as const;

/** What the line at the bottom says. Empty when there is nothing to say. */
function says(screen: Screen, state: State): string {
  switch (screen) {
    case "loading": return state.finder === "loading" ? "Getting ready" : "Starting the camera";
    case "photo-opening": return state.finder === "loading" ? "Getting ready" : "Opening your photo";
    case "watching": return state.hint ? "Try pointing at one thing." : state.things.length && !state.taps ? "Tap a thing to see its price." : "";
    case "closer": return "Not sure which thing you mean. Move closer and tap it again.";
    case "nothing": return "No price for that. Tap a thing instead.";
    case "tapped": return "Looking";
    default: return "";
  }
}

function photoSays({ note, things }: State): string {
  if (note?.what === "closer") return "Not sure which thing you mean. Tap its middle, or choose a photo taken from closer.";
  if (note?.what === "nothing") return "No price for that. Tap a thing instead.";
  return things.length ? "Tap a thing to see its price." : "Nothing stands out here. Tap the thing you mean, or choose another photo.";
}

/** All words and papers over the picture. It only gets a state and sends events. */
export function Look({ screen, state, send }: Props) {
  const { frozen } = state;
  const step = frozen?.step;
  const back = (
    <button type="button" className="plain" onClick={() => send({ type: "back" })}>
      {frozen?.from !== "photo" ? "Back to the camera" : step?.name === "pick" || step?.name === "opening" ? "Close the photo" : "Back to the photo"}
    </button>
  );
  const line = says(screen, state);
  return (
    <>
      {screen !== "welcome" && <h1 className="unseen">Pricey 2.0</h1>}
      <Strip says={line} late={screen === "tapped"}>
        {(screen === "loading" || screen === "photo-opening") && state.finder === "loading" && <Loading percent={state.percent} />}
        {(screen === "tapped" || screen === "photo-opening") && back}
      </Strip>
      {screen === "welcome" && <Welcome send={send} />}
      {screen === "no-camera" && <NoCamera state={state} send={send} />}
      {screen === "cannot" && (
        <Page>
          <Heading>This phone can’t find things yet</Heading>
          <p>The part that looks at the picture does not run here. It works on an iPhone with iOS 26 or later, and in Chrome on newer Android phones.</p>
          <div className="actions"><button type="button" className="press" onClick={() => send({ type: "try-finder" })}>Try again</button></div>
        </Page>
      )}
      {screen === "unreached" && (
        <Sheet>
          <Heading>The download stopped</Heading>
          <p>Check your connection, then try again.</p>
          <div className="actions"><button type="button" className="press" onClick={() => send({ type: "try-finder" })}>Try again</button></div>
        </Sheet>
      )}
      {screen === "photo" && (
        <Sheet key={frozen!.number}>
          <Heading>Your photo</Heading>
          <p role="status">{photoSays(state)}</p>
          <div className="actions">
            <PhotoButton onPhoto={(file) => send({ type: "photo", file })}>Choose another photo</PhotoButton>
            {back}
          </div>
        </Sheet>
      )}
      {step?.name === "known" && <Sheet key={`${frozen!.number} ${step.item.id}`}><Tag step={step} send={send} /><div className="actions">{back}</div></Sheet>}
      {step?.name === "unsure" && (
        <Sheet key={`${frozen!.number} unsure`}>
          <Heading>Is it one of these?</Heading>
          <ul className="choices">
            {step.choices.map((item) => <li key={item.id}><button type="button" className="choice" onClick={() => send({ type: "choose", id: item.id })}>{fullName(item)}</button></li>)}
            <li><button type="button" className="choice" onClick={() => send({ type: "choose", id: null })}>None of these</button></li>
          </ul>
          <p>Or try another angle, with the name or logo in view.</p>
          <div className="actions">{back}</div>
        </Sheet>
      )}
      {step?.name === "angle" && (
        <Sheet key={`${frozen!.number} angle`}>
          <Heading>Try another angle</Heading>
          <p>Not sure what this is. Show its front, or the side with the name or logo.</p>
          <div className="actions">{back}</div>
        </Sheet>
      )}
      {step?.name === "failed" && screen === "failed" && (
        <Sheet key={`${frozen!.number} failed`}>
          <Heading>{failures[step.why][0]}</Heading>
          <p>{failures[step.why][1]}</p>
          <div className="actions"><button type="button" className="press" onClick={() => send({ type: "again" })}>Try again</button>{back}</div>
        </Sheet>
      )}
    </>
  );
}
