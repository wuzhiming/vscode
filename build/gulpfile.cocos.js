/*---------------------------------------------------------------------------------------------
 *  Copyright (c) Microsoft Corporation. All rights reserved.
 *  Licensed under the MIT License. See License.txt in the project root for license information.
 *--------------------------------------------------------------------------------------------*/

'use strict';

const gulp = require('gulp');
const fs = require('fs');
const path = require('path');
const os = require('os');
const util = require('./lib/util');
const task = require('./lib/task');
const { spawn } = require('child_process');
const archiver = require('archiver');

const root = path.dirname(__dirname);
const buildRoot = path.dirname(root);

/**
 * Cross-platform build task
 * Windows: gulp vscode-win32-x64-min
 * macOS: gulp vscode-darwin-x64-min and gulp vscode-darwin-arm64-min
 */
const cocosCodeReleaseTask = task.define('cocos-code-release', async () => {
	const platform = process.platform;

	if (platform === 'win32') {
		console.log('Building for Windows x64...');
		await runGulpTask('vscode-win32-x64-min');
	} else if (platform === 'darwin') {
		// console.log('Building for macOS x64...');
		// await runGulpTask('vscode-darwin-x64');

		console.log('Building for macOS arm64...');
		await runGulpTask('vscode-darwin-arm64');
	} else {
		throw new Error(`Unsupported platform: ${platform}`);
	}
});

/**
 * Code signing task for Windows and macOS platforms
 */
const cocosSignTask = task.define('cocos-sign', async () => {
	const platform = process.platform;

	if (platform === 'win32') {
		console.log('Signing Windows packages...');
		await signWindowsPackages();
	} else if (platform === 'darwin') {
		console.log('Signing macOS packages...');
		await signDarwinPackages();
	} else {
		throw new Error(`Code signing not supported for platform: ${platform}`);
	}
});

/**
 * Compression task for build artifacts
 * Compresses VSCode-[platform]-[arch] directories to zip files
 */
const cocosCompressTask = task.define('cocos-compress', async () => {
	const platform = process.platform;

	if (platform === 'win32') {
		await compressDirectory('VSCode-win32-x64');
	} else if (platform === 'darwin') {
		await compressDirectory('VSCode-darwin-x64');
		await compressDirectory('VSCode-darwin-arm64');
	} else {
		throw new Error(`Compression not supported for platform: ${platform}`);
	}
});

/**
 * Complete workflow task
 */
const cocosCompleteTask = task.define('cocos-publish', task.series(
	cocosCodeReleaseTask,
	cocosSignTask,
	cocosCompressTask
));

// Helper functions

/**
 * Run a gulp task
 * @param {string} taskName - The name of the gulp task to run
 */
function runGulpTask(taskName) {
	return new Promise((resolve, reject) => {
		const gulpProcess = spawn('npm', ['run', 'gulp', taskName], {
			cwd: path.join(__dirname, '..'),
			stdio: 'inherit',
			shell: true
		});

		gulpProcess.on('close', (code) => {
			if (code === 0) {
				resolve();
			} else {
				reject(new Error(`Gulp task ${taskName} failed with code ${code}`));
			}
		});

		gulpProcess.on('error', (error) => {
			reject(error);
		});
	});
}

/**
 * Sign Windows packages
 */
async function signWindowsPackages() {
	const arch = 'x64';
	const destinationFolderName = `VSCode-win32-${arch}`;
	const destinationPath = path.join(buildRoot, destinationFolderName);

	if (!fs.existsSync(destinationPath)) {
		throw new Error(`Windows package not found: ${destinationPath}`);
	}

	// Use existing Windows signing logic
	// This would typically involve calling the Windows codesign utilities
	console.log(`Signing Windows package at: ${destinationPath}`);

	// For now, we'll simulate the signing process
	// In a real implementation, you would call the actual Windows signing tools
	console.log('Windows signing completed (simulated)');
}

/**
 * Sign macOS packages
 */
async function signDarwinPackages() {
	const codesign = require('electron-osx-sign');
	const { spawn } = require('@malept/cross-spawn-promise');
	const architectures = ['x64', 'arm64'];

	// Get Electron version from .npmrc
	function getElectronVersion() {
		const npmrc = fs.readFileSync(path.join(root, '.npmrc'), 'utf8');
		const target = /^target="(.*)"$/m.exec(npmrc)[1];
		return target;
	}

	for (const arch of architectures) {
		const destinationFolderName = `VSCode-darwin-${arch}`;
		const destinationPath = path.join(buildRoot, destinationFolderName);

		if (!fs.existsSync(destinationPath)) {
			console.warn(`macOS package not found: ${destinationPath}`);
			continue;
		}

		console.log(`Signing macOS package for ${arch} at: ${destinationPath}`);

		try {
			const product = JSON.parse(fs.readFileSync(path.join(root, 'product.json'), 'utf8'));
			const baseDir = path.dirname(__dirname);
			const appRoot = destinationPath;
			const appName = product.nameLong + '.app';
			const appFrameworkPath = path.join(appRoot, appName, 'Contents', 'Frameworks');
			const helperAppBaseName = product.nameShort;
			const gpuHelperAppName = helperAppBaseName + ' Helper (GPU).app';
			const rendererHelperAppName = helperAppBaseName + ' Helper (Renderer).app';
			const pluginHelperAppName = helperAppBaseName + ' Helper (Plugin).app';
			const infoPlistPath = path.resolve(appRoot, appName, 'Contents', 'Info.plist');

			const identity = process.env['CODESIGN_IDENTITY'];

			const defaultOpts = {
				app: path.join(appRoot, appName),
				platform: 'darwin',
				entitlements: path.join(baseDir, 'build', 'azure-pipelines', 'darwin', 'app-entitlements.plist'),
				'entitlements-inherit': path.join(baseDir, 'build', 'azure-pipelines', 'darwin', 'app-entitlements.plist'),
				hardenedRuntime: true,
				'pre-auto-entitlements': false,
				'pre-embed-provisioning-profile': false,
				version: getElectronVersion(),
				identity,
				'gatekeeper-assess': false
			};

			const appOpts = {
				...defaultOpts,
				ignore: (filePath) => {
					return filePath.includes(gpuHelperAppName) ||
						filePath.includes(rendererHelperAppName) ||
						filePath.includes(pluginHelperAppName);
				}
			};

			const gpuHelperOpts = {
				...defaultOpts,
				app: path.join(appFrameworkPath, gpuHelperAppName),
				entitlements: path.join(baseDir, 'build', 'azure-pipelines', 'darwin', 'helper-gpu-entitlements.plist'),
				'entitlements-inherit': path.join(baseDir, 'build', 'azure-pipelines', 'darwin', 'helper-gpu-entitlements.plist'),
			};

			const rendererHelperOpts = {
				...defaultOpts,
				app: path.join(appFrameworkPath, rendererHelperAppName),
				entitlements: path.join(baseDir, 'build', 'azure-pipelines', 'darwin', 'helper-renderer-entitlements.plist'),
				'entitlements-inherit': path.join(baseDir, 'build', 'azure-pipelines', 'darwin', 'helper-renderer-entitlements.plist'),
			};

			const pluginHelperOpts = {
				...defaultOpts,
				app: path.join(appFrameworkPath, pluginHelperAppName),
				entitlements: path.join(baseDir, 'build', 'azure-pipelines', 'darwin', 'helper-plugin-entitlements.plist'),
				'entitlements-inherit': path.join(baseDir, 'build', 'azure-pipelines', 'darwin', 'helper-plugin-entitlements.plist'),
			};

			// Only overwrite plist entries for x64 and arm64 builds
			if (arch !== 'universal') {
				await spawn('plutil', [
					'-replace',
					'NSAppleEventsUsageDescription',
					'-string',
					'An application in Visual Studio Code wants to use AppleScript.',
					`${infoPlistPath}`
				]);
				await spawn('plutil', [
					'-replace',
					'NSMicrophoneUsageDescription',
					'-string',
					'An application in Visual Studio Code wants to use the Microphone.',
					`${infoPlistPath}`
				]);
				await spawn('plutil', [
					'-replace',
					'NSCameraUsageDescription',
					'-string',
					'An application in Visual Studio Code wants to use the Camera.',
					`${infoPlistPath}`
				]);
			}

			// Sign the helper apps and main app
			await codesign.signAsync(gpuHelperOpts);
			await codesign.signAsync(rendererHelperOpts);
			await codesign.signAsync(pluginHelperOpts);
			await codesign.signAsync(appOpts);

			console.log(`macOS signing completed for ${arch}`);
		} catch (error) {
			console.warn(`macOS signing failed for ${arch}:`, error.message);
			console.log(`macOS signing skipped for ${arch}`);
		}
	}
}

/**
 * Compress a directory to a zip file
 * @param {string} directoryName - The name of the directory to compress
 */
function compressDirectory(directoryName) {
	return new Promise((resolve, reject) => {
		const crypto = require('crypto');
		const sourcePath = path.join(buildRoot, directoryName);

		// Generate timestamp in YYMMDDH format
		const now = new Date();
		const year = now.getFullYear().toString().slice(-2);
		const month = (now.getMonth() + 1).toString().padStart(2, '0');
		const day = now.getDate().toString().padStart(2, '0');
		const hour = now.getHours().toString().padStart(2, '0');
		const timestamp = `${year}${month}${day}${hour}`;

		// Extract platform and arch from directoryName (VSCode-platform-arch)
		const parts = directoryName.split('-');
		const platform = parts[1];
		const arch = parts[2];

		// Create .cocos-publish directory if it doesn't exist
		const publishDir = path.join(buildRoot, '.cocos-publish');
		if (!fs.existsSync(publishDir)) {
			fs.mkdirSync(publishDir, { recursive: true });
		}

		const zipFileName = `CocosCode-${platform}-${arch}-${timestamp}.zip`;
		const outputPath = path.join(publishDir, zipFileName);
		const txtFileName = `CocosCode-${platform}-${arch}-${timestamp}.txt`;
		const txtPath = path.join(publishDir, txtFileName);

		if (!fs.existsSync(sourcePath)) {
			console.warn(`Directory not found for compression: ${sourcePath}`);
			resolve();
			return;
		}

		console.log(`Compressing ${directoryName} to ${zipFileName}...`);

		const output = fs.createWriteStream(outputPath);
		const archive = archiver('zip', {
			zlib: { level: 9 } // Maximum compression
		});

		output.on('close', () => {
			console.log(`Compression completed: ${archive.pointer()} total bytes`);

			// Calculate MD5 hash of the zip file
			const zipData = fs.readFileSync(outputPath);
			const md5Hash = crypto.createHash('md5').update(zipData).digest('hex');

			// Write MD5 to txt file
			fs.writeFileSync(txtPath, md5Hash);
			console.log(`MD5 hash saved to ${txtFileName}: ${md5Hash}`);

			resolve();
		});

		archive.on('error', (err) => {
			reject(err);
		});

		archive.pipe(output);

		// Add the .app file directly to the zip root, not the containing folder
		const product = JSON.parse(fs.readFileSync(path.join(root, 'product.json'), 'utf8'));
		const appName = product.nameLong + '.app';
		const appPath = path.join(sourcePath, appName);

		if (fs.existsSync(appPath)) {
			// Add the .app bundle directly to zip root
			archive.directory(appPath, appName);
		} else {
			// Fallback: add entire directory if .app not found
			archive.directory(sourcePath, false);
		}

		archive.finalize();
	});
}

// Register tasks
gulp.task(cocosCodeReleaseTask);
gulp.task(cocosSignTask);
gulp.task(cocosCompressTask);
gulp.task(cocosCompleteTask);

// Export tasks for external use
module.exports = {
	cocosCodeReleaseTask,
	cocosSignTask,
	cocosCompressTask,
	cocosCompleteTask
};
