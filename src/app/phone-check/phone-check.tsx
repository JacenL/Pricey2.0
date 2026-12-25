"use client";

import { useRef, useState } from "react";
import { followCamera, type Camera } from "../../phone-check/camera";
import { startClue } from "../../phone-check/clue";
import { startClient, type Client } from "../../phone-check/client";
import { measure, report, TEST_SECONDS } from "../../phone-check/run";

type Step = "start" | "loading" | "ready" | "testing" | "done" | "failed";

export default function PhoneCheck() {
  const video = useRef<HTMLVideoElement>(null);
  const started = useRef<Client>(undefined);
  const clue = useRef<ReturnType<typeof startClue>>(undefined);
  const attempt = useRef(0);
  const [step, setStep] = useState<Step>("start");
  const [text, setText] = useState("");
  const [copied, setCopied] = useState("");
  const [ended, setEnded] = useState("");

  function fail(error: unknown) {
    setStep("failed");
    setText(`It stopped: ${error instanceof Error ? error.message : String(error)}\nReload the page to try again.\n${navigator.userAgent}`);
    clue.current?.now("showing an error");
  }

  async function load() {
    setStep("loading");
    setText("Loading.");
    try {
      clue.current ??= startClue(sessionStorage, window);
      clue.current.now("loading");
      setEnded(clue.current.ended ?? "");
      started.current = await startClient((megabytes) => setText(`Loading: ${megabytes.toFixed(0)} MB received`));
      setText("Loaded. Point the camera at a few things on a desk, then start.");
      clue.current.now("loaded and waiting");
      setStep("ready");
    } catch (error) {
      fail(error);
    }
  }

  async function test() {
    const client = started.current;
    const view = video.current;
    if (!client || !view) return;
    attempt.current += 1;
    setStep("testing");
    setText("Starting the camera.");
    clue.current?.now("starting the camera");
    setCopied("");
    let stream: MediaStream | undefined;
    let camera: Camera | undefined;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: false, video: { facingMode: "environment", width: { ideal: 1280 } } });
      view.srcObject = stream;
      await view.play();
      camera = followCamera(view);
      clue.current?.now("testing");
      setText(`${TEST_SECONDS} seconds left. Move the phone slowly.`);
      const measured = await measure(client, camera, (left) => setText(`${left} seconds left. Move the phone slowly.`));
      setText(report(client, measured, clue.current?.ended, navigator.userAgent));
      clue.current?.now("showing the results");
      setStep("done");
    } catch (error) {
      fail(error);
    } finally {
      camera?.stop();
      stream?.getTracks().forEach((track) => track.stop());
      view.srcObject = null;
    }
  }

  async function copy() {
    const from = attempt.current;
    try {
      await navigator.clipboard.writeText(text);
      if (from === attempt.current) setCopied("Copied.");
    } catch {
      if (from === attempt.current) setCopied("Your phone did not allow copying. Take a screenshot instead.");
    }
  }

  return (
    <main>
      <h1>Phone check</h1>
      <p>This measures how fast your phone finds and recognises things. Nothing the camera sees leaves the phone.</p>
      {step === "start" && <button onClick={load}>Load the models (use Wi-Fi)</button>}
      {(step === "ready" || step === "done") && <button onClick={test}>Start the {TEST_SECONDS} second test</button>}
      <video ref={video} muted playsInline hidden={step !== "testing"} style={{ width: "100%" }} />
      {ended && <p>Last time, the browser ended this page while it was doing this: {ended}.</p>}
      <pre role="status" style={{ whiteSpace: "pre-wrap" }}>{text}</pre>
      {step === "done" && <button onClick={copy}>Copy the results</button>}
      {step === "done" && <p role="status">{copied}</p>}
    </main>
  );
}
