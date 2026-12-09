/**
 * Manual Verification Script for Smart Reminders — CampusFlow AI
 *
 * Usage:
 *   node scripts/test_smart_reminders.js [email]
 *
 * Runs the reminder sweep immediately for the specified student (default: harsh@chitkara.edu.in)
 * and prints the evaluated/sent/skipped summary.
 */

'use strict';

const path = require('path');
const mongoose = require('mongoose');
const dotenv = require('dotenv');

dotenv.config({ path: path.resolve(__dirname, '../.env') });

const connectDB = require('../config/db');
const User = require('../models/User');
const { runReminderSweep } = require('../services/reminderService');

async function main() {
  const targetEmail = (process.argv[2] || 'harsh@chitkara.edu.in').trim().toLowerCase();
  await connectDB();

  try {
    const user = await User.findOne({ email: targetEmail });
    if (!user) {
      console.error(`No user found with email: ${targetEmail}`);
      process.exitCode = 1;
      return;
    }

    const summary = await runReminderSweep({ userId: user._id });
    console.log('\nSmart Reminder Sweep Summary:');
    console.log(JSON.stringify(summary, null, 2));
  } finally {
    await mongoose.disconnect();
  }
}

main().catch((err) => {
  console.error('Smart reminder script failed:', err);
  process.exit(1);
});
