"use strict";

// The computer opponent's Web Worker: runs its search (player.js ComputerPlayer, which has the messages) off the
// page's thread, so the page stays responsive while it thinks. Started by src/client/computer-session.js.

import { ComputerPlayer } from "./player.js";

// Run fn after any messages that have arrived: a MessageChannel's message, which (unlike setTimeout) isn't
// slowed down when it is used again and again
const channel = new MessageChannel();
/** @type {(() => void)[]} */
const deferred = [];
channel.port1.onmessage = () => { deferred.shift()?.(); };
const defer = fn => {
	deferred.push(fn);
	channel.port2.postMessage(null);
};

const player = new ComputerPlayer(reply => self.postMessage(reply), defer);
self.onmessage = event => player.receive(event.data);
