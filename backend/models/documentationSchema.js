const mongoose = require('mongoose');

// A reference link ("Documentation and Links"): shared by Client and Lead.
const documentationSchema = new mongoose.Schema({
  title: {
    type: String,
    required: [true, 'File title is required'],
    trim: true,
    maxlength: [100, 'File title cannot exceed 100 characters']
  },
  driveLink: {
    type: String,
    required: [true, 'Drive link is required'],
    trim: true,
    maxlength: [2000, 'Drive link is too long'],
    validate: {
      validator: (v) => /^https?:\/\/\S+$/i.test(v),
      message: 'Drive link must be a valid http(s) URL'
    }
  },
  description: {
    type: String,
    trim: true,
    default: '',
    maxlength: [50, 'Description cannot exceed 50 characters']
  }
}, { timestamps: true });

module.exports = documentationSchema;
