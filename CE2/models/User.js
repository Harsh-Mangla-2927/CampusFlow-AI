const mongoose = require('mongoose');
const bcrypt = require('bcryptjs');

const userSchema = new mongoose.Schema(
  {
    name: {
      type: String,
      required: [true, 'Name is required'],
      trim: true,
      minlength: [2, 'Name must be at least 2 characters'],
      maxlength: [50, 'Name cannot exceed 50 characters'],
    },
    email: {
      type: String,
      required: [true, 'Email is required'],
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^\S+@\S+\.\S+$/, 'Please enter a valid email address'],
    },
    password: {
      type: String,
      required: [
        function () {
          return this.authProvider !== 'google' && !this.googleId;
        },
        'Password is required',
      ],
      minlength: [6, 'Password must be at least 6 characters'],
      select: false, // Never returned in queries by default
    },
    authProvider: {
      type: String,
      enum: ['local', 'google'],
      default: 'local',
    },
    googleId: {
      type: String,
      unique: true,
      sparse: true,
      default: undefined,
    },
    avatar: {
      type: String,
      default: null,
    },
    university: {
      type: String,
      required: [
        function () {
          return this.authProvider !== 'google' && !this.googleId;
        },
        'University is required',
      ],
      trim: true,
      default: '',
    },
    course: {
      type: String,
      required: [
        function () {
          return this.authProvider !== 'google' && !this.googleId;
        },
        'Course is required',
      ],
      trim: true,
      default: '',
    },
    semester: {
      type: Number,
      required: [
        function () {
          return this.authProvider !== 'google' && !this.googleId;
        },
        'Semester is required',
      ],
      min: [1, 'Semester must be between 1 and 8'],
      max: [8, 'Semester must be between 1 and 8'],
      default: 1,
    },
    profilePicture: {
      type: String,
      default: null,
    },
    section: {
      type: String,
      trim: true,
      default: '',
    },
    rollNumber: {
      type: String,
      trim: true,
      default: '',
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    emailVerified: {
      type: Boolean,
      default: false,
    },
    emailVerifiedAt: {
      type: Date,
      default: null,
    },
    onboardingCompleted: {
      type: Boolean,
      default: false,
    },
    reminderPreferences: {
      enabled: { type: Boolean, default: true },
      deadline24h: { type: Boolean, default: true },
      attendanceDropping: { type: Boolean, default: true },
      conflictAlerts: { type: Boolean, default: true },
    },
    passwordResetToken: {
      type: String,
      select: false,
    },
    passwordResetExpires: {
      type: Date,
      select: false,
    },
  },
  {
    timestamps: true,
  }
);

// Hash password before saving (Mongoose 7+: async hooks must NOT call next())
userSchema.pre('save', async function () {
  if (!this.isModified('password') || !this.password) return;
  const salt = await bcrypt.genSalt(12);
  this.password = await bcrypt.hash(this.password, salt);
});

// Method to compare entered password with hashed password
userSchema.methods.matchPassword = async function (enteredPassword) {
  if (!this.password || !enteredPassword) return false;
  return await bcrypt.compare(enteredPassword, this.password);
};

module.exports = mongoose.model('User', userSchema);
