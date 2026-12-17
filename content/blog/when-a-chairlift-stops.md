---
title: What a phone can tell you when a chairlift stops
description: Chairlifts stop for ordinary reasons all the time. A phone in your pocket has a tiny altimeter that can notice the difference between a normal ride and a stalled chair. Here is how that works, and where it fails.
date: 2026-12-09
updated: 2026-12-09
category: Inside the build
tags: sensors, chairlifts, privacy
cover: /assets/blog/chairlift-snow.webp
coverAlt: A chairlift cable and pulley wheels dusted with fresh snow during a mountain snowstorm
coverWidth: 1280
coverHeight: 691
---

A chairlift stops. It might be a slow loading group, a misload, a gust of wind, a ski patrol response, or a mechanical fault. Most stops last a few seconds. Some last several minutes. Riders in the air have very little information about which kind they are in.

Phones cannot talk to the lift's control system. But they do carry a sensor that can tell whether the chair is moving up, sitting still, or gently swaying in the wind. That sensor is the barometer.

## A tiny altimeter in your pocket

Most smartphones include a barometer to help measure altitude for navigation and fitness. It reads air pressure. As you go up, pressure falls. As you go down, pressure rises.

On a chairlift, the change is small but regular. A chair moving uphill at steady speed produces a slow, steady drop in pressure. When the chair stops, the drop stops. When the lift starts again, the drop resumes.

The idea is simple: watch the pressure trend over a short window of time. A steady climb means moving. A flat trend means stopped. A sharp change could be a gust of wind, a door opening, or the chair swinging through a tower. Those are noise, not motion.

GPS elevation can stand in when a phone has no barometer, but it is slower and noisier. It may take several seconds to notice a stop, and it can drift under trees or in a canyon. The barometer is faster because it measures pressure directly, not position.

## Why a phone is not a lift sensor

A lift operator knows what the lift is doing because the lift tells them. A phone is inferring it. That difference matters.

Phones get moved, bumped, and tucked into pockets. A gust of wind can change pressure at the sensor. A gondola cabin is sealed better than an open chair. A skier who stands up to get ready can shake the phone enough to create false readings. A barometer is also affected by weather fronts, though those changes happen over hours, not seconds.

So the useful signal is not one reading. It is a short pattern: repeated, consistent pressure changes that match the lift's known ride profile.

Even then, the phone cannot tell you why a lift stopped. It cannot know whether the stop is a normal slow-down or an emergency. It certainly cannot tell you it is safe to do anything. That is the operator's call and ski patrol's, always.

## What vrtIQ does with that signal

While a rider is on a chair, the vrtIQ app uses the phone barometer if it is available, or GPS elevation when it is not, to classify the chair as moving or stopped.

If enough fresh signals from riders on the same chair say it has stopped, the app can show that chair as on hold or closed for a short time. A brief stop of a few seconds is treated as normal operation. A stop that lasts longer is different. When signals stop arriving, the app returns to the operator's status after a short window. It does not keep a phone-based hold forever.

Two rules keep this honest:

- **The operator's status is still the foundation.** Phone motion is a supplement for the time between operator updates, not a replacement.
- **Only the result leaves your phone.** The app sends the derived state, the source, and how long it has lasted. Raw pressure and altitude readings stay on the device. There is no GPS trail, no pressure history, and no personal data in that message.

This matters for privacy, but it also matters for battery and data. A tiny summary uses far less of both than streaming sensor readings to a server.

## What riders can actually do with it

When a chair is marked as stopped, the most useful information is not "the lift is broken." It is "the wait just got worse."

A stopped chair stops draining the queue at the bottom. If the stop lasts three minutes, the line grows by roughly the number of riders who would have loaded during those three minutes. For a quad loading every nine seconds, that is about 80 people. Even after the chair starts moving again, that extra group takes time to work through the queue.

That is why a stopped chair can change your next move. If the lift you were heading toward just stopped, the wait you see at its base may be about to get longer. If you have another option nearby, it may be worth taking it now rather than after you have already skied down to the base.

## The limits are part of the feature

Sensor inference is always a guess, and the app should say so. The status may be late by a few seconds. A short stop may be missed. A lift that is running slowly may look stopped. A phone that is in a pocket with a tight strap may behave differently from one on a lanyard.

That is why vrtIQ labels what it knows. A live measurement, a forecast, an operator status, and a phone motion signal are different kinds of information. Showing them as one confident number would be easier to market and worse for you.

The goal is modest: notice a real stop a little sooner, show it carefully, and let riders make a better decision. The chairlift still has the last word.
