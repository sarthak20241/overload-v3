package com.overload.glance

/** The app's colours for the theme picked in the app: a copy of targets/widget/Theme.swift. */
internal class Palette(
  val sky: IntArray,
  /** The app's page under the sky. */
  val sheet: Int,
  val text: Int,
  val soft: Int,
  /** Empty part of a ring or a bar, and quiet buttons. */
  val track: Int,
  val accent: Int,
  val onAccent: Int,
  val body: Int,
  val lit: Int,
  val kcal: Int,
  val protein: Int,
  val carbs: Int,
  val fat: Int,
) {
  companion object {
    private fun hex(v: Long, opacity: Double = 1.0) = (v or ((opacity * 255).toLong() shl 24)).toInt()

    val STOP = hex(0xff5a52)
    val LIVE = hex(0x10b981)

    private val dark = Palette(
      sky = intArrayOf(hex(0x0c1018), hex(0x171c2a), hex(0x232838)), sheet = hex(0x000000),
      text = hex(0xffffff), soft = hex(0xa0a0a8), track = hex(0xffffff, 0.11), accent = hex(0xffffff), onAccent = hex(0x0b0b0c),
      body = hex(0x9fb6e6), lit = hex(0x8f7dff),
      kcal = hex(0x6f96e6), protein = hex(0xe0876b), carbs = hex(0x52b9ae), fat = hex(0xd4a73c),
    )
    private val light = Palette(
      sky = intArrayOf(hex(0xc9d9f2), hex(0xe8e6f3), hex(0xf6e4d8)), sheet = hex(0xf6f6f4),
      text = hex(0x1a1a1a), soft = hex(0x645d58), track = hex(0x000000, 0.08), accent = hex(0x111112), onAccent = hex(0xffffff),
      body = hex(0x8a8a93), lit = hex(0x3b5bdb),
      kcal = hex(0x2b50a0), protein = hex(0xbf4d34), carbs = hex(0x2c8a80), fat = hex(0x9e7b1f),
    )
    private val volt = Palette(
      sky = intArrayOf(hex(0x4a2fff), hex(0x2f1cc4), hex(0x1a1270)), sheet = hex(0x06070b),
      text = hex(0xffffff), soft = hex(0xdcdcf5), track = hex(0xffffff, 0.16), accent = hex(0xeeff00), onAccent = hex(0x0a0c10),
      body = hex(0xb9b4ff), lit = hex(0xe0f2ff),
      kcal = hex(0xb4a9ff), protein = hex(0xeeff00), carbs = hex(0x5ad1ff), fat = hex(0xff9d5c),
    )

    fun named(name: String?) = when (name) { "light" -> light; "volt" -> volt; else -> dark }
  }
}
