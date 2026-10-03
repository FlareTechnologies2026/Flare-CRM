const mongoose = require('mongoose');

const expenseSchema = new mongoose.Schema({
  description: {
    type: String,
    required: [true, 'Please add a description'],
    trim: true,
    maxlength: [200, 'Description cannot be more than 200 characters']
  },
  amount: {
    type: Number,
    required: [true, 'Please add the expense amount'],
    min: [0, 'Amount cannot be negative']
  },
  category: {
    type: String,
    required: [true, 'Please select a category'],
    enum: ['Travel', 'Snacks', 'Office Supplies', 'Software', 'Marketing', 'Miscellaneous']
  },
  remarks: {
    type: String,
    trim: true,
    maxlength: [500, 'Remarks cannot be more than 500 characters']
  },
  paidBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User',
    required: [true, 'Please specify who paid']
  },
  receipt: {
    data: { type: String },
    contentType: { type: String },
    filename: { type: String },
    size: { type: Number }
  },
  date: {
    type: Date,
    default: Date.now
  },
  settledAt: {
    type: Date,
    default: null
  },
  createdBy: {
    type: mongoose.Schema.Types.ObjectId,
    ref: 'User'
  },
  isActive: {
    type: Boolean,
    default: true
  }
}, {
  timestamps: true
});

module.exports = mongoose.model('Expense', expenseSchema);
